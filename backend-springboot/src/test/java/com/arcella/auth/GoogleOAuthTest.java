package com.arcella.auth;

import static org.assertj.core.api.Assertions.assertThat;

import tools.jackson.databind.JsonNode;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.Date;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.stream.Collectors;
import org.bson.Document;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Google sign-in against a fake Google: it publishes signing keys, and its token endpoint checks the client secret
 * and the PKCE verifier before returning an ID token, which each test can alter to try an attack.
 */
class GoogleOAuthTest extends AuthTestBase {
  private static final String CLIENT_ID = "test-client.apps.googleusercontent.com";
  private static final String CLIENT_SECRET = "test-client-secret";
  private static final RSAKey GOOGLE_KEY = key("google-key");
  private static final RSAKey ATTACKER_KEY = key("google-key");
  private static final Map<String, Pending> PENDING = new ConcurrentHashMap<>();
  private static final HttpServer GOOGLE = fakeGoogle();

  private record Pending(JWTClaimsSet claims, String challenge, RSAKey signer) {}

  @DynamicPropertySource
  static void google(DynamicPropertyRegistry registry) {
    String base = "http://localhost:" + GOOGLE.getAddress().getPort();
    registry.add("arcella.google.client-id", () -> CLIENT_ID);
    registry.add("arcella.google.client-secret", () -> CLIENT_SECRET);
    registry.add("arcella.google.redirect-uri", () -> "http://localhost:5000/api/auth/google/callback");
    registry.add("arcella.google.authorization-uri", () -> base + "/authorize");
    registry.add("arcella.google.token-uri", () -> base + "/token");
    registry.add("arcella.google.jwks-uri", () -> base + "/jwks");
  }

  /** Starts a sign-in, has "Google" approve it with these claims (changed by `tweak`), and returns the callback's reply. */
  private Reply googleSignIn(String intent, String userId, boolean terms, String sub, String email, Consumer<JWTClaimsSet.Builder> tweak, RSAKey signer) throws Exception {
    Map<String, Object> start = new HashMap<>(Map.of("intent", intent, "acceptTerms", terms, "next", "/settings"));
    if (userId != null) start.put("userId", userId);
    Map<String, String> query = query(call("POST", "/internal/auth/google/start", start).body().get("url").asString());
    JWTClaimsSet.Builder claims = new JWTClaimsSet.Builder().issuer("https://accounts.google.com").audience(CLIENT_ID).subject(sub).claim("email", email).claim("email_verified", true)
        .claim("name", "Gita Google").claim("nonce", query.get("nonce")).issueTime(new Date()).expirationTime(Date.from(Instant.now().plusSeconds(300)));
    if (tweak != null) tweak.accept(claims);
    String code = "code-" + UUID.randomUUID();
    PENDING.put(code, new Pending(claims.build(), query.get("code_challenge"), signer));
    return call("POST", "/internal/auth/google/callback", Map.of("state", query.get("state"), "code", code, "client", CLIENT));
  }

  private Reply googleSignIn(String intent, boolean terms, String sub, String email) throws Exception {
    return googleSignIn(intent, null, terms, sub, email, null, GOOGLE_KEY);
  }

  @Test
  void startsAStandardAuthorizationCodeRequestWithPkceStateAndNonce() throws Exception {
    String url = call("POST", "/internal/auth/google/start", Map.of("intent", "login", "acceptTerms", false, "next", "/settings")).body().get("url").asString();
    Map<String, String> query = query(url);
    assertThat(query).containsEntry("response_type", "code").containsEntry("scope", "openid email profile").containsEntry("code_challenge_method", "S256").containsEntry("client_id", CLIENT_ID);
    assertThat(query.get("state")).hasSizeGreaterThan(40);
    assertThat(query.get("nonce")).hasSizeGreaterThan(40);
    Document stored = mongo.getCollection("oauthstates").find().first();
    assertThat(stored.getString("stateHash")).isNotEqualTo(query.get("state")).hasSize(64);
    assertThat(url).doesNotContain(CLIENT_SECRET);
  }

  @Test
  void signsUpANewMemberAndSignsThemInAgainBySub() throws Exception {
    JsonNode first = googleSignIn("signup", true, "google-sub-1", "Gita@Example.com").body();
    assertThat(first.get("result").get("session").get("accessToken").asString()).isNotBlank();
    assertThat(first.get("next").asString()).isEqualTo("/settings");
    Document user = mongo.getCollection("users").find(new Document("email", "gita@example.com")).first();
    assertThat(user.getString("googleId")).isEqualTo("google-sub-1");
    assertThat(user.getBoolean("emailVerified")).isTrue();
    assertThat(user.getBoolean("passwordSet")).isFalse();
    assertThat(user.get("termsAcceptedAt")).isNotNull();
    assertThat(googleSignIn("login", false, "google-sub-1", "gita@example.com").body().get("result").has("session")).isTrue();
    assertThat(mongo.getCollection("users").countDocuments(new Document("email", "gita@example.com"))).isEqualTo(1);
  }

  @Test
  void needsAnAccountOrAcceptedTermsBeforeCreatingOne() throws Exception {
    assertThat(googleSignIn("login", false, "google-sub-2", "new@example.com").body().get("code").asString()).isEqualTo("no_account");
    assertThat(googleSignIn("signup", false, "google-sub-2", "new@example.com").body().get("code").asString()).isEqualTo("no_account");
    assertThat(mongo.getCollection("users").countDocuments()).isZero();
  }

  @Test
  void refusesForgedReusedAndExpiredStates() throws Exception {
    assertThat(call("POST", "/internal/auth/google/callback", Map.of("state", "made-up", "code", "x", "client", CLIENT)).body().get("code").asString()).isEqualTo("oauth_state");
    Map<String, String> query = query(call("POST", "/internal/auth/google/start", Map.of("intent", "signup", "acceptTerms", true)).body().get("url").asString());
    mongo.getCollection("oauthstates").updateMany(new Document(), new Document("$set", new Document("createdAt", Date.from(Instant.now().minusSeconds(900)))));
    assertThat(call("POST", "/internal/auth/google/callback", Map.of("state", query.get("state"), "code", "x", "client", CLIENT)).body().get("code").asString()).isEqualTo("oauth_state");
    // Used once (even unsuccessfully), a state is gone.
    assertThat(call("POST", "/internal/auth/google/callback", Map.of("state", query.get("state"), "code", "x", "client", CLIENT)).body().get("code").asString()).isEqualTo("oauth_state");
  }

  @Test
  void refusesIdTokensWithTheWrongNonceAudienceIssuerExpiryOrSignature() throws Exception {
    Map<String, Consumer<JWTClaimsSet.Builder>> attacks = Map.of(
        "nonce", claims -> claims.claim("nonce", "replayed-nonce"),
        "audience", claims -> claims.audience("someone-elses-client"),
        "issuer", claims -> claims.issuer("https://evil.example"),
        "expiry", claims -> claims.expirationTime(Date.from(Instant.now().minusSeconds(600))));
    for (var attack : attacks.entrySet()) {
      Reply reply = googleSignIn("signup", null, true, "google-sub-3", "victim@example.com", attack.getValue(), GOOGLE_KEY);
      assertThat(reply.body().get("code").asString()).as(attack.getKey()).isEqualTo("oauth_invalid_token");
    }
    assertThat(googleSignIn("signup", null, true, "google-sub-3", "victim@example.com", null, ATTACKER_KEY).body().get("code").asString()).isEqualTo("oauth_invalid_token");
    assertThat(googleSignIn("signup", null, true, "google-sub-3", "victim@example.com", claims -> claims.claim("email_verified", false), GOOGLE_KEY).body().get("code").asString()).isEqualTo("email_unverified");
    assertThat(mongo.getCollection("users").countDocuments()).isZero();
  }

  @Test
  void neverLinksByEmailAloneButLetsAMemberConnectGoogleFromSettings() throws Exception {
    JsonNode session = member("owner@example.com");
    String userId = session.get("userId").asString();
    Reply takeover = googleSignIn("login", false, "attacker-sub", "owner@example.com");
    assertThat(takeover.status()).isEqualTo(409);
    assertThat(takeover.body().get("code").asString()).isEqualTo("email_taken");

    Reply linked = googleSignIn("link", userId, false, "owner-sub", "owner.personal@example.com", null, GOOGLE_KEY);
    assertThat(linked.body().get("linked").asBoolean()).isTrue();
    assertThat(googleSignIn("login", false, "owner-sub", "owner.personal@example.com").body().get("result").get("session").get("userId").asString()).isEqualTo(userId);

    JsonNode other = member("other@example.com");
    assertThat(googleSignIn("link", other.get("userId").asString(), false, "owner-sub", "x@example.com", null, GOOGLE_KEY).body().get("code").asString()).isEqualTo("google_in_use");

    assertThat(call("DELETE", "/internal/auth/users/" + userId + "/google", null).status()).isEqualTo(200);
    assertThat(mongo.getCollection("users").find(new Document("email", "owner@example.com")).first().containsKey("googleId")).isFalse();
  }

  @Test
  void claimsAnUnverifiedAccountAndRetiresItsUnprovenPassword() throws Exception {
    call("POST", "/internal/auth/register", Map.of("name", "Squatter", "email", "real@example.com", "password", PASSWORD, "type", "student", "acceptTerms", true, "client", CLIENT));
    assertThat(googleSignIn("login", false, "real-sub", "real@example.com").body().get("result").has("session")).isTrue();
    Reply squatter = call("POST", "/internal/auth/login", Map.of("identifier", "real@example.com", "password", PASSWORD, "client", CLIENT));
    assertThat(squatter.status()).isEqualTo(401);
    String googleOnly = mongo.getCollection("users").find(new Document("email", "real@example.com")).first().getObjectId("_id").toHexString();
    assertThat(call("DELETE", "/internal/auth/users/" + googleOnly + "/google", null).status()).isEqualTo(400); // no password to fall back on
  }

  @Test
  void failsSafelyWhenTheCodeExchangeIsRefusedAndKeepsRedirectsInsideArcella() throws Exception {
    Map<String, String> query = query(call("POST", "/internal/auth/google/start", Map.of("intent", "signup", "acceptTerms", true, "next", "//evil.example/steal")).body().get("url").asString());
    mongo.getCollection("oauthstates").updateMany(new Document(), new Document("$set", new Document("verifier", "a-different-verifier-than-the-challenge-was-made-from")));
    PENDING.put("pkce-code", new Pending(new JWTClaimsSet.Builder().build(), query.get("code_challenge"), GOOGLE_KEY));
    assertThat(call("POST", "/internal/auth/google/callback", Map.of("state", query.get("state"), "code", "pkce-code", "client", CLIENT)).body().get("code").asString()).isEqualTo("oauth_failed");
    assertThat(mongo.getCollection("oauthstates").countDocuments()).isZero();
    assertThat(com.arcella.auth.oauth.GoogleServiceAccess.safePath("//evil.example/steal")).isEqualTo("/");
    assertThat(com.arcella.auth.oauth.GoogleServiceAccess.safePath("https://evil.example")).isEqualTo("/");
    assertThat(com.arcella.auth.oauth.GoogleServiceAccess.safePath("/settings?section=security")).isEqualTo("/settings?section=security");
  }

  private static Map<String, String> query(String url) {
    return Arrays.stream(URI.create(url).getRawQuery().split("&")).map(pair -> pair.split("=", 2))
        .collect(Collectors.toMap(pair -> pair[0], pair -> URLDecoder.decode(pair[1], StandardCharsets.UTF_8)));
  }

  private static RSAKey key(String id) {
    try {
      return new RSAKeyGenerator(2048).keyID(id).generate();
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }

  /** The fake Google: /jwks publishes the real key; /token checks the secret and PKCE, then signs the prepared claims. */
  private static HttpServer fakeGoogle() {
    try {
      HttpServer server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
      server.createContext("/jwks", exchange -> {
        byte[] body = new JWKSet(GOOGLE_KEY.toPublicJWK()).toString().getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(200, body.length);
        exchange.getResponseBody().write(body);
        exchange.close();
      });
      server.createContext("/token", exchange -> {
        Map<String, String> form = Arrays.stream(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8).split("&")).map(pair -> pair.split("=", 2))
            .collect(Collectors.toMap(pair -> pair[0], pair -> URLDecoder.decode(pair[1], StandardCharsets.UTF_8)));
        Pending pending = PENDING.remove(form.get("code"));
        String answer;
        int status = 200;
        try {
          String challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(form.get("code_verifier").getBytes(StandardCharsets.US_ASCII)));
          if (pending == null || !CLIENT_SECRET.equals(form.get("client_secret")) || !challenge.equals(pending.challenge())) throw new IllegalStateException();
          SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(pending.signer().getKeyID()).build(), pending.claims());
          jwt.sign(new RSASSASigner(pending.signer()));
          answer = "{\"id_token\":\"" + jwt.serialize() + "\"}";
        } catch (Exception error) {
          status = 400;
          answer = "{\"error\":\"invalid_grant\"}";
        }
        byte[] body = answer.getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
        exchange.close();
      });
      server.start();
      return server;
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }
}
