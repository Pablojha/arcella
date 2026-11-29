package com.arcella.auth;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.junit.jupiter.api.Test;

/** Only correctly signed, recent requests from Node get in; health probes are open and reveal nothing. */
class InternalSecurityTest extends AuthTestBase {

  @Test
  void refusesUnsignedForgedStaleAndTamperedRequests() throws Exception {
    assertThat(unsigned("GET", "/internal/auth/keys").status()).isEqualTo(401);
    assertThat(send("GET", "/internal/auth/keys", null, System.currentTimeMillis(), "a-different-secret-that-is-long-enough").status()).isEqualTo(401);
    assertThat(send("GET", "/internal/auth/keys", null, System.currentTimeMillis() - 120_000, SECRET).status()).isEqualTo(401);
    assertThat(call("GET", "/internal/auth/keys", null).status()).isEqualTo(200);
    // The same request succeeds when signed as sent, and is refused when its body changed after signing.
    assertThat(call("POST", "/internal/auth/resend-code", Map.of("email", "a@test.arcella")).status()).isEqualTo(200);
    byte[] signedFor = json.writeValueAsBytes(Map.of("email", "a@test.arcella"));
    byte[] sent = json.writeValueAsBytes(Map.of("email", "b@test.arcella"));
    assertThat(raw("POST", "/internal/auth/resend-code", signedFor, sent).status()).isEqualTo(401);
    assertThat(unsigned("GET", "/anything-else").status()).isIn(401, 403);
  }

  @Test
  void healthIsOpenAndSaysNothingMore() throws Exception {
    Reply health = unsigned("GET", "/actuator/health");
    assertThat(health.status()).isEqualTo(200);
    assertThat(health.body().get("status").asString()).isEqualTo("UP");
    assertThat(health.body().has("components")).isFalse(); // no database names, versions or hosts
    assertThat(unsigned("GET", "/actuator/health/readiness").status()).isEqualTo(200);
    assertThat(unsigned("GET", "/actuator/health/liveness").status()).isEqualTo(200);
    assertThat(unsigned("GET", "/actuator/env").status()).isIn(401, 403);
  }

  @Test
  void publishesOnlyThePublicKey() throws Exception {
    Reply keys = call("GET", "/internal/auth/keys", null);
    String text = keys.body().toString();
    assertThat(text).contains("\"kty\":\"RSA\"").contains("\"n\":").doesNotContain("\"d\":").doesNotContain("\"p\":");
  }
}
