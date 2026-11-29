package com.arcella.auth.oauth;

import com.arcella.auth.audit.AuditService;
import com.arcella.auth.config.AuthProperties;
import com.arcella.auth.dto.AuthResult;
import com.arcella.auth.dto.ClientInfo;
import com.arcella.auth.entity.Records.OAuthState;
import com.arcella.auth.entity.UserAccount;
import com.arcella.auth.exception.AuthException;
import com.arcella.auth.security.Passwords;
import com.arcella.auth.security.Tokens;
import com.arcella.auth.service.Accounts;
import com.arcella.auth.service.SessionService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.bson.Document;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;

/**
 * Google sign-in with OpenID Connect's Authorization Code flow, run entirely on the server.
 *
 * Flow: Node asks `start` for Google's URL and sends the browser there. Google returns the browser to Node's callback
 * with `code` and `state`; Node passes both to `callback`, which exchanges the code (with the PKCE verifier and the
 * client secret, which never leave this service) and checks the ID token.
 *
 * Security:
 * - `state` is random, stored only as a hash, valid for 10 minutes and usable once, so callbacks can't be forged or
 *   replayed. PKCE (S256) binds the code to this exchange, and the `nonce` binds the ID token to this sign-in.
 * - The ID token's signature (Google's published keys), issuer, audience, expiry and nonce are all checked, and its
 *   email must be marked verified by Google.
 * - Accounts are linked by Google's stable `sub`, never silently by email: a Google login whose email belongs to an
 *   existing verified Arcella account is refused, and the member links Google from Settings after signing in with
 *   their password. An unverified account (nobody proved the inbox) is claimed by whoever proves it through Google,
 *   and its old password stops working.
 * - The address to return to afterwards must be a path inside Arcella, so the flow can't be used as an open redirect.
 */
@Service
public class GoogleService {
  private static final Duration STATE_LIFETIME = Duration.ofMinutes(10);
  private static final Duration KEYS_LIFETIME = Duration.ofHours(1);
  private static final Set<String> INTENTS = Set.of("login", "signup", "link");

  private final AuthProperties.Google google;
  private final MongoTemplate mongo;
  private final Accounts accounts;
  private final Passwords passwords;
  private final SessionService sessions;
  private final AuditService audit;
  private final ObjectMapper json;
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
  private JWKSet keys;
  private Instant keysFetched = Instant.EPOCH;

  public GoogleService(AuthProperties properties, MongoTemplate mongo, Accounts accounts, Passwords passwords, SessionService sessions, AuditService audit, ObjectMapper json) {
    this.google = properties.google();
    this.mongo = mongo;
    this.accounts = accounts;
    this.passwords = passwords;
    this.sessions = sessions;
    this.audit = audit;
    this.json = json;
  }

  /** The outcome Node turns into cookies and a redirect: a session, or a confirmed link to an existing account. */
  public record Outcome(AuthResult result, boolean linked, String next) {}

  /** Starts a sign-in (`login`), a sign-up (`signup`, after the member accepted the terms) or a link (`link`). */
  public Map<String, String> start(String intent, String userId, boolean acceptTerms, String next) {
    if (!google.configured()) throw new AuthException(503, "Google sign-in isn't set up yet.", "google_unavailable");
    if (!INTENTS.contains(intent)) throw new AuthException(400, "Invalid request");
    if ("link".equals(intent)) accounts.byId(userId);
    String state = Tokens.randomToken(32);
    String nonce = Tokens.randomToken(32);
    String verifier = Tokens.randomToken(48);
    mongo.insert(new Document("stateHash", Tokens.sha256(state)).append("verifier", verifier).append("nonce", nonce).append("intent", intent)
        .append("userId", "link".equals(intent) ? userId : null).append("acceptTerms", acceptTerms).append("next", safePath(next)).append("createdAt", new Date()), "oauthstates");
    Map<String, String> query = new LinkedHashMap<>();
    query.put("client_id", google.clientId());
    query.put("redirect_uri", google.redirectUri());
    query.put("response_type", "code");
    query.put("scope", "openid email profile");
    query.put("state", state);
    query.put("nonce", nonce);
    query.put("code_challenge", challenge(verifier));
    query.put("code_challenge_method", "S256");
    query.put("prompt", "select_account");
    return Map.of("url", google.authorizationUri() + "?" + form(query));
  }

  public Outcome callback(String state, String code, ClientInfo client) {
    OAuthState started = mongo.findAndRemove(Query.query(Criteria.where("stateHash").is(Tokens.sha256(state))), OAuthState.class);
    if (started == null || started.createdAt().isBefore(Instant.now().minus(STATE_LIFETIME))) throw new AuthException(400, "This Google sign-in expired. Please try again.", "oauth_state");
    JWTClaimsSet claims = verifiedIdToken(exchange(code, started.verifier()), started.nonce());
    String subject = claims.getSubject();
    String email = Accounts.normalEmail(stringClaim(claims, "email"));
    if (!Boolean.TRUE.equals(claims.getClaim("email_verified")) || email == null) throw new AuthException(400, "Google hasn't verified this email address, so it can't be used to sign in.", "email_unverified");
    UserAccount linked = mongo.findOne(Query.query(Criteria.where("googleId").is(subject)), UserAccount.class);

    if ("link".equals(started.intent())) {
      if (linked != null && !linked.id().equals(started.userId())) throw new AuthException(409, "That Google account is already connected to another Arcella account.", "google_in_use");
      accounts.update(started.userId(), new Update().set("googleId", subject));
      audit.record(started.userId(), "google_linked", client);
      return new Outcome(null, true, started.next());
    }
    if (linked != null) return signIn(linked, client, started.next(), "google_login");

    UserAccount existing = accounts.byEmail(email);
    if (existing != null && existing.verified()) {
      throw new AuthException(409, "An Arcella account already uses this email. Log in with your password, then connect Google in Settings → Security.", "email_taken");
    }
    if (existing != null) {
      // Nobody had proved this inbox; Google just did. The old, unproven password stops working.
      accounts.update(existing.id(), new Update().set("googleId", subject).set("emailVerified", true).set("password", passwords.hash(Tokens.randomToken(32))).set("passwordSet", false));
      return signIn(accounts.byId(existing.id()), client, started.next(), "google_claimed_unverified_account");
    }
    if (!"signup".equals(started.intent()) || !Boolean.TRUE.equals(started.acceptTerms())) {
      throw new AuthException(404, "No Arcella account uses this Google account yet. Create one and agree to the terms first.", "no_account");
    }
    if (accounts.signupsPaused()) throw new AuthException(503, "New sign-ups are paused for a short while. Please try again later.");
    String name = stringClaim(claims, "name") == null ? email.split("@")[0] : stringClaim(claims, "name");
    accounts.insert(new Document("name", name).append("email", email).append("username", accounts.newUsername(name)).append("password", passwords.hash(Tokens.randomToken(32)))
        .append("passwordSet", false).append("googleId", subject).append("emailVerified", true).append("type", "student").append("role", "user").append("isAdmin", false)
        .append("status", "active").append("termsAcceptedAt", new Date()));
    return signIn(accounts.byEmail(email), client, started.next(), "register_google");
  }

  /** Disconnects Google; only possible with a password set, so the member can still sign in afterwards. */
  public void unlink(String userId) {
    UserAccount user = accounts.byId(userId);
    if (!user.hasPassword()) throw new AuthException(400, "Set a password first, so you can still sign in without Google.");
    accounts.update(userId, new Update().unset("googleId"));
    audit.record(userId, "google_unlinked", null);
  }

  private Outcome signIn(UserAccount user, ClientInfo client, String next, String event) {
    Accounts.assertUsable(user);
    accounts.grantAdminIfListed(user);
    audit.record(user.id(), event, client);
    return new Outcome(AuthResult.of(sessions.start(user, client)), false, next);
  }

  /** Swaps the authorization code for Google's ID token, proving this exchange with the PKCE verifier. */
  private String exchange(String code, String verifier) {
    Map<String, String> body = new LinkedHashMap<>();
    body.put("code", code);
    body.put("client_id", google.clientId());
    body.put("client_secret", google.clientSecret());
    body.put("redirect_uri", google.redirectUri());
    body.put("grant_type", "authorization_code");
    body.put("code_verifier", verifier);
    try {
      HttpRequest request = HttpRequest.newBuilder(URI.create(google.tokenUri())).timeout(Duration.ofSeconds(10)).header("Content-Type", "application/x-www-form-urlencoded").POST(HttpRequest.BodyPublishers.ofString(form(body))).build();
      HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
      JsonNode token = json.readTree(response.body());
      if (response.statusCode() != 200 || !token.hasNonNull("id_token")) throw new IllegalStateException("token endpoint answered " + response.statusCode());
      return token.get("id_token").asText();
    } catch (Exception error) {
      throw new AuthException(400, "Google didn't confirm the sign-in. Please try again.", "oauth_failed");
    }
  }

  /** Checks an ID token's signature against Google's keys, then its issuer, audience, expiry and nonce. */
  JWTClaimsSet verifiedIdToken(String idToken, String nonce) {
    try {
      SignedJWT jwt = SignedJWT.parse(idToken);
      if (!JWSAlgorithm.RS256.equals(jwt.getHeader().getAlgorithm())) throw new IllegalStateException("algorithm");
      RSAKey key = keyFor(jwt.getHeader().getKeyID());
      if (key == null || !jwt.verify(new RSASSAVerifier(key))) throw new IllegalStateException("signature");
      JWTClaimsSet claims = jwt.getJWTClaimsSet();
      Date now = new Date();
      boolean valid = google.issuers().contains(claims.getIssuer())
          && claims.getAudience().contains(google.clientId())
          && claims.getExpirationTime() != null && claims.getExpirationTime().toInstant().plusSeconds(60).isAfter(now.toInstant())
          && MessageDigest.isEqual(nonce.getBytes(StandardCharsets.UTF_8), String.valueOf(claims.getClaim("nonce")).getBytes(StandardCharsets.UTF_8))
          && (claims.getClaim("azp") == null || google.clientId().equals(claims.getClaim("azp")));
      if (!valid) throw new IllegalStateException("claims");
      return claims;
    } catch (AuthException error) {
      throw error;
    } catch (Exception error) {
      throw new AuthException(400, "Google's answer couldn't be verified. Please try again.", "oauth_invalid_token");
    }
  }

  /** Google's signing keys, cached for an hour and fetched again when a token names a key we don't have. */
  private synchronized RSAKey keyFor(String kid) throws Exception {
    if (keys == null || keysFetched.isBefore(Instant.now().minus(KEYS_LIFETIME)) || keys.getKeyByKeyId(kid) == null) {
      HttpRequest request = HttpRequest.newBuilder(URI.create(google.jwksUri())).timeout(Duration.ofSeconds(5)).build();
      keys = JWKSet.parse(http.send(request, HttpResponse.BodyHandlers.ofString()).body());
      keysFetched = Instant.now();
    }
    return keys.getKeyByKeyId(kid) instanceof RSAKey rsa ? rsa : null;
  }

  private static String challenge(String verifier) {
    try {
      return Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }

  /** Only a path inside Arcella ("/settings"), never another site ("//evil.example", "https://…"). */
  static String safePath(String next) {
    return next != null && next.startsWith("/") && !next.startsWith("//") && !next.contains("\\") && next.length() <= 200 ? next : "/";
  }

  private static String stringClaim(JWTClaimsSet claims, String name) {
    Object value = claims.getClaim(name);
    return value instanceof String text && !text.isBlank() ? text : null;
  }

  private static String form(Map<String, String> values) {
    return values.entrySet().stream().map(entry -> entry.getKey() + "=" + URLEncoder.encode(entry.getValue(), StandardCharsets.UTF_8)).collect(Collectors.joining("&"));
  }
}
