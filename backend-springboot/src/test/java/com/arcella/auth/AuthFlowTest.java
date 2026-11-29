package com.arcella.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.arcella.auth.security.Totp;
import tools.jackson.databind.JsonNode;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jwt.SignedJWT;
import java.time.Instant;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.bson.Document;
import org.bson.types.ObjectId;
import org.junit.jupiter.api.Test;

/** Every sign-in flow end to end against a real database. */
class AuthFlowTest extends AuthTestBase {

  private Map<String, Object> register(String email, String password) {
    Map<String, Object> body = new HashMap<>(Map.of("name", "Asha Rao", "email", email, "password", password, "type", "student", "acceptTerms", true, "client", CLIENT));
    return body;
  }

  private Document userDoc(String email) {
    return mongo.getCollection("users").find(new Document("email", email)).first();
  }

  @Test
  void registersVerifiesAndSignsInWithEmailOrUsername() throws Exception {
    Reply weak = call("POST", "/internal/auth/register", register("asha@test.arcella", "password123"));
    assertThat(weak.status()).isEqualTo(400);
    assertThat(weak.body().get("message").asString()).contains("too common");
    Map<String, Object> noTerms = register("asha@test.arcella", PASSWORD);
    noTerms.put("acceptTerms", false);
    assertThat(call("POST", "/internal/auth/register", noTerms).body().get("message").asString()).isEqualTo("Please accept the Terms of Use and Privacy Policy");

    Map<String, Object> withUsername = register("asha@test.arcella", PASSWORD);
    withUsername.put("username", "asha_rao");
    Reply registered = call("POST", "/internal/auth/register", withUsername);
    assertThat(registered.status()).isEqualTo(201);
    assertThat(registered.body().get("verify").asBoolean()).isTrue();
    Document stored = userDoc("asha@test.arcella");
    assertThat(stored.getString("password")).startsWith("$argon2id$").doesNotContain(PASSWORD);
    assertThat(stored.getBoolean("emailVerified")).isFalse();

    // Unverified accounts can't sign in; they get the code step again.
    assertThat(call("POST", "/internal/auth/login", Map.of("identifier", "asha@test.arcella", "password", PASSWORD, "client", CLIENT)).body().get("verify").asBoolean()).isTrue();
    Reply wrongCode = call("POST", "/internal/auth/verify-email", Map.of("email", "asha@test.arcella", "code", "000000", "client", CLIENT));
    assertThat(wrongCode.status()).isEqualTo(400);
    assertThat(wrongCode.body().get("message").asString()).contains("attempts left");
    // Asked again within 30 seconds: not re-sent, and the answer is the same as for an unknown address.
    assertThat(call("POST", "/internal/auth/resend-code", Map.of("email", "asha@test.arcella")).body()).isEqualTo(call("POST", "/internal/auth/resend-code", Map.of("email", "nobody@test.arcella")).body());
    JsonNode session = call("POST", "/internal/auth/verify-email", Map.of("email", "asha@test.arcella", "code", registered.body().get("devCode").asString(), "client", CLIENT)).body().get("session");
    assertThat(session.get("accessToken").asString()).isNotBlank();

    Map<String, Object> twin = register("asha@test.arcella", PASSWORD);
    assertThat(call("POST", "/internal/auth/register", twin).status()).isEqualTo(409);
    Map<String, Object> taken = register("other@test.arcella", PASSWORD);
    taken.put("username", "asha_rao");
    assertThat(call("POST", "/internal/auth/register", taken).body().get("message").asString()).isEqualTo("That username is taken. Try another.");

    for (String identifier : List.of("asha@test.arcella", "ASHA_RAO", "asha_rao")) {
      assertThat(call("POST", "/internal/auth/login", Map.of("identifier", identifier, "password", PASSWORD, "client", CLIENT)).body().has("session")).isTrue();
    }
    Reply wrong = call("POST", "/internal/auth/login", Map.of("identifier", "asha@test.arcella", "password", "Wrong-Password-1", "client", CLIENT));
    Reply unknown = call("POST", "/internal/auth/login", Map.of("identifier", "nobody@test.arcella", "password", "Wrong-Password-1", "client", CLIENT));
    assertThat(wrong.status()).isEqualTo(401);
    assertThat(unknown.body()).isEqualTo(wrong.body()); // same answer: no account enumeration
  }

  @Test
  void issuesAccessTokensNodeCanCheckWithThePublicKey() throws Exception {
    JsonNode session = member("keys@test.arcella");
    RSAKey key = (RSAKey) JWKSet.parse(call("GET", "/internal/auth/keys", null).body().toString()).getKeys().get(0);
    SignedJWT access = SignedJWT.parse(session.get("accessToken").asString());
    assertThat(access.verify(new RSASSAVerifier(key))).isTrue();
    assertThat(access.getJWTClaimsSet().getAudience()).containsExactly("arcella-api");
    assertThat(access.getJWTClaimsSet().getIssuer()).isEqualTo("arcella-auth");
    assertThat(access.getJWTClaimsSet().getStringClaim("sid")).isEqualTo(session.get("sid").asString());
    long minutes = (access.getJWTClaimsSet().getExpirationTime().getTime() - System.currentTimeMillis()) / 60_000;
    assertThat(minutes).isBetween(8L, 10L);
    // Only the hash of the refresh token is stored.
    Document stored = mongo.getCollection("refreshtokens").find().first();
    assertThat(stored.getString("tokenHash")).hasSize(64).isNotEqualTo(session.get("refreshToken").asString());
  }

  @Test
  void rotatesRefreshTokensAndEndsTheSessionWhenAnOldOneIsReused() throws Exception {
    JsonNode first = member("rotate@test.arcella");
    String original = first.get("refreshToken").asString();
    JsonNode second = call("POST", "/internal/auth/refresh", Map.of("refreshToken", original, "client", CLIENT)).body();
    assertThat(second.get("refreshToken").asString()).isNotEqualTo(original);
    assertThat(second.get("sid").asString()).isEqualTo(first.get("sid").asString());

    // Two tabs refreshing at once: the second gets "in progress", not a sign-out.
    Reply concurrent = call("POST", "/internal/auth/refresh", Map.of("refreshToken", original, "client", CLIENT));
    assertThat(concurrent.status()).isEqualTo(409);
    assertThat(concurrent.body().get("code").asString()).isEqualTo("refresh_in_progress");

    // Later reuse means the token was copied: the device is signed out and its newer token stops working too.
    mongo.getCollection("refreshtokens").updateMany(new Document("usedAt", new Document("$ne", null)), new Document("$set", new Document("usedAt", Date.from(Instant.now().minusSeconds(60)))));
    Reply stolen = call("POST", "/internal/auth/refresh", Map.of("refreshToken", original, "client", CLIENT));
    assertThat(stolen.status()).isEqualTo(401);
    assertThat(mongo.getCollection("devices").countDocuments(new Document("_id", new ObjectId(first.get("sid").asString())))).isZero();
    assertThat(call("POST", "/internal/auth/refresh", Map.of("refreshToken", second.get("refreshToken").asString(), "client", CLIENT)).status()).isEqualTo(401);
    assertThat(mongo.getCollection("authevents").countDocuments(new Document("event", "refresh_token_reused"))).isEqualTo(1);
  }

  @Test
  void signsOutOneDeviceOthersOrAllAndKeepsDevicesPrivate() throws Exception {
    JsonNode phone = member("devices@test.arcella");
    String userId = phone.get("userId").asString();
    JsonNode laptop = call("POST", "/internal/auth/login", Map.of("identifier", "devices@test.arcella", "password", PASSWORD, "client", Map.of("ip", "198.51.100.2", "agent", "Other browser"))).body().get("session");
    assertThat(laptop.get("newDevice").asBoolean()).isTrue();
    assertThat(call("GET", "/internal/auth/users/" + userId + "/sessions", null).body()).hasSize(2);
    assertThat(call("GET", "/internal/auth/users/" + userId + "/history", null).body().get(0).get("ok").asBoolean()).isTrue();

    JsonNode stranger = member("stranger@test.arcella");
    assertThat(call("DELETE", "/internal/auth/users/" + stranger.get("userId").asString() + "/sessions/" + laptop.get("sid").asString(), null).status()).isEqualTo(404);

    Reply others = call("POST", "/internal/auth/users/" + userId + "/sessions/end-others", Map.of("sid", phone.get("sid").asString()));
    assertThat(others.body().get("signedOut")).hasSize(1);
    assertThat(call("POST", "/internal/auth/refresh", Map.of("refreshToken", laptop.get("refreshToken").asString(), "client", CLIENT)).status()).isEqualTo(401);
    assertThat(call("POST", "/internal/auth/logout", Map.of("refreshToken", phone.get("refreshToken").asString())).body().get("signedOut")).hasSize(1);
    assertThat(call("POST", "/internal/auth/refresh", Map.of("refreshToken", phone.get("refreshToken").asString(), "client", CLIENT)).status()).isEqualTo(401);
  }

  @Test
  void locksAnAccountForAWhileAfterRepeatedFailures() throws Exception {
    member("locked@test.arcella");
    Map<String, Object> wrong = Map.of("identifier", "locked@test.arcella", "password", "Wrong-Password-1", "client", CLIENT);
    for (int attempt = 0; attempt < 5; attempt++) assertThat(call("POST", "/internal/auth/login", wrong).status()).isEqualTo(401);
    Reply locked = call("POST", "/internal/auth/login", Map.of("identifier", "locked@test.arcella", "password", PASSWORD, "client", CLIENT));
    assertThat(locked.status()).isEqualTo(429);
    assertThat(locked.body().get("code").asString()).isEqualTo("locked");
  }

  @Test
  void upgradesOldBcryptAndNodeArgon2PasswordsWithoutAReset() throws Exception {
    Date now = new Date();
    mongo.getCollection("users").insertOne(new Document("name", "Old Member").append("email", "old@test.arcella").append("username", "old-member").append("emailVerified", true)
        .append("password", "$2b$10$lYiBVT6LG7EKyqjC3jFod.JTwCee/j0B5nfucSu5sff9WWaFozHu2").append("role", "user").append("status", "active").append("createdAt", now));
    mongo.getCollection("users").insertOne(new Document("name", "Node Member").append("email", "node@test.arcella").append("username", "node-member").append("emailVerified", true)
        .append("password", "$argon2id$v=19$m=19456,p=1,t=2$5g52+aVOvgwR07Q6VWFvnQ$kVdyh5TDUzjnx9pEP7Er/0ubrc8NLEL99V8aowgEdm4").append("role", "user").append("status", "active").append("createdAt", now));
    for (String email : List.of("old@test.arcella", "node@test.arcella")) {
      assertThat(call("POST", "/internal/auth/login", Map.of("identifier", email, "password", "Studio-Pass-2026", "client", CLIENT)).body().has("session")).isTrue();
    }
    assertThat(userDoc("old@test.arcella").getString("password")).startsWith("$argon2id$v=19$m=19456,t=2,p=1$");
  }

  @Test
  void resetsAPasswordOnceWithAFreshCodeAndEndsEverySession() throws Exception {
    JsonNode session = member("reset@test.arcella");
    Reply unknown = call("POST", "/internal/auth/forgot", Map.of("email", "nobody@test.arcella"));
    assertThat(unknown.body().toString()).isEqualTo("{\"ok\":true}");
    String code = call("POST", "/internal/auth/forgot", Map.of("email", "reset@test.arcella")).body().get("devCode").asString();
    Map<String, Object> reset = Map.of("email", "reset@test.arcella", "code", code, "password", "New-Drafting-Table-7", "client", CLIENT);
    assertThat(call("POST", "/internal/auth/reset", Map.of("email", "reset@test.arcella", "code", code, "password", "password1234", "client", CLIENT)).status()).isEqualTo(400);
    Reply done = call("POST", "/internal/auth/reset", reset);
    assertThat(done.status()).isEqualTo(200);
    assertThat(done.body().get("session").get("signedOut")).hasSize(1);
    assertThat(call("POST", "/internal/auth/reset", reset).body().get("message").asString()).contains("expired"); // used once
    assertThat(call("POST", "/internal/auth/refresh", Map.of("refreshToken", session.get("refreshToken").asString(), "client", CLIENT)).status()).isEqualTo(401);
    assertThat(userDoc("reset@test.arcella").get("passwordChangedAt")).isNotNull();

    // An expired code is refused even if correct.
    mongo.getCollection("otps").deleteMany(new Document());
    String late = call("POST", "/internal/auth/forgot", Map.of("email", "reset@test.arcella")).body().get("devCode").asString();
    mongo.getCollection("otps").updateMany(new Document(), new Document("$set", new Document("expiresAt", Date.from(Instant.now().minusSeconds(5)))));
    assertThat(call("POST", "/internal/auth/reset", Map.of("email", "reset@test.arcella", "code", late, "password", "Another-Table-88", "client", CLIENT)).body().get("message").asString()).contains("expired");
  }

  @Test
  void changesThePasswordKeepingThisDeviceOnly() throws Exception {
    JsonNode phone = member("change@test.arcella");
    JsonNode laptop = call("POST", "/internal/auth/login", Map.of("identifier", "change@test.arcella", "password", PASSWORD, "client", CLIENT)).body().get("session");
    String userId = phone.get("userId").asString();
    String path = "/internal/auth/users/" + userId + "/password";
    assertThat(call("POST", path, Map.of("sid", phone.get("sid").asString(), "current", "Wrong-Password-1", "password", "Fresh-Table-2027", "client", CLIENT)).status()).isEqualTo(400);
    JsonNode changed = call("POST", path, Map.of("sid", phone.get("sid").asString(), "current", PASSWORD, "password", "Fresh-Table-2027", "client", CLIENT)).body();
    assertThat(changed.get("sid").asString()).isEqualTo(phone.get("sid").asString());
    assertThat(changed.get("signedOut").get(0).asString()).isEqualTo(laptop.get("sid").asString());
    assertThat(call("POST", "/internal/auth/users/" + userId + "/confirm-password", Map.of("password", "Fresh-Table-2027")).status()).isEqualTo(200);
    assertThat(call("POST", "/internal/auth/users/" + userId + "/confirm-password", Map.of("password", PASSWORD)).status()).isEqualTo(400);
  }

  @Test
  void runsTwoFactorSignInWithOneTimeCodesAndRecoveryCodes() throws Exception {
    JsonNode session = member("totp@test.arcella");
    String base = "/internal/auth/users/" + session.get("userId").asString() + "/2fa/";
    String secret = call("POST", base + "setup", null).body().get("secret").asString();
    long step = System.currentTimeMillis() / 30_000;
    assertThat(call("POST", base + "enable", Map.of("code", Totp.codeAt(secret, step + 5))).status()).isEqualTo(400);
    JsonNode recovery = call("POST", base + "enable", Map.of("code", Totp.codeAt(secret, step))).body().get("recoveryCodes");
    assertThat(recovery).hasSize(8);
    assertThat(userDoc("totp@test.arcella").get("twoFactor", Document.class).getList("recovery", String.class)).doesNotContain(recovery.get(0).asString());

    String ticket = call("POST", "/internal/auth/login", Map.of("identifier", "totp@test.arcella", "password", PASSWORD, "client", CLIENT)).body().get("ticket").asString();
    assertThat(call("POST", "/internal/auth/2fa/login", Map.of("ticket", ticket, "code", Totp.codeAt(secret, step), "client", CLIENT)).status()).isEqualTo(401); // already used to enable
    assertThat(call("POST", "/internal/auth/2fa/login", Map.of("ticket", ticket, "code", Totp.codeAt(secret, step + 1), "client", CLIENT)).body().has("session")).isTrue();
    assertThat(call("POST", "/internal/auth/2fa/login", Map.of("ticket", ticket, "code", recovery.get(0).asString().toUpperCase(), "client", CLIENT)).body().has("session")).isTrue();
    assertThat(call("POST", "/internal/auth/2fa/login", Map.of("ticket", ticket, "code", recovery.get(0).asString(), "client", CLIENT)).status()).isEqualTo(401);
    // A ticket is for the code step only; it never works as an access token's audience.
    assertThat(SignedJWT.parse(ticket).getJWTClaimsSet().getAudience()).doesNotContain("arcella-api");
    assertThat(call("POST", "/internal/auth/2fa/login", Map.of("ticket", "forged.ticket.value", "code", "123456", "client", CLIENT)).status()).isEqualTo(401);
    assertThat(call("POST", base + "disable", Map.of("password", PASSWORD, "code", recovery.get(1).asString())).status()).isEqualTo(200);
  }

  @Test
  void refusesSuspendedAccountsGrantsListedAdminsAndHonoursPausedSignups() throws Exception {
    JsonNode boss = member("boss@test.arcella");
    assertThat(userDoc("boss@test.arcella").getString("role")).isEqualTo("super_admin");
    member("banned@test.arcella");
    mongo.getCollection("users").updateOne(new Document("email", "banned@test.arcella"), new Document("$set", new Document("status", "banned").append("statusReason", "Spam")));
    Reply banned = call("POST", "/internal/auth/login", Map.of("identifier", "banned@test.arcella", "password", PASSWORD, "client", CLIENT));
    assertThat(banned.status()).isEqualTo(403);
    assertThat(banned.body().get("message").asString()).isEqualTo("This account has been banned. Reason: Spam");
    mongo.getCollection("featureflags").insertOne(new Document("key", "signups_paused").append("enabled", true));
    assertThat(call("POST", "/internal/auth/register", register("late@test.arcella", PASSWORD)).status()).isEqualTo(503);
    assertThat(boss.get("userId").asString()).isNotBlank();
  }
}
