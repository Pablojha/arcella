package com.arcella.auth.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.arcella.auth.config.AuthProperties;
import com.arcella.auth.exception.AuthException;
import org.junit.jupiter.api.Test;

/** Hashing, policy and TOTP, checked against values produced by the Node backend's own code. */
class CryptoTest {
  // Made by the Node backend (`argon2` library, which writes m,p,t) and `bcryptjs`, for the password below.
  private static final String NODE_ARGON2 = "$argon2id$v=19$m=19456,p=1,t=2$5g52+aVOvgwR07Q6VWFvnQ$kVdyh5TDUzjnx9pEP7Er/0ubrc8NLEL99V8aowgEdm4";
  private static final String NODE_BCRYPT = "$2b$10$lYiBVT6LG7EKyqjC3jFod.JTwCee/j0B5nfucSu5sff9WWaFozHu2";
  private static final String NODE_PASSWORD = "Studio-Pass-2026";

  private final Passwords passwords = new Passwords(new AuthProperties(null, null, null, true, false, null, 30, null));

  @Test
  void verifiesPasswordsHashedByTheNodeBackend() {
    assertThat(passwords.matches(NODE_PASSWORD, NODE_ARGON2)).isTrue();
    assertThat(passwords.matches(NODE_PASSWORD, NODE_BCRYPT)).isTrue();
    assertThat(passwords.matches("wrong-password", NODE_ARGON2)).isFalse();
    assertThat(passwords.matches("wrong-password", NODE_BCRYPT)).isFalse();
    assertThat(passwords.matches(NODE_PASSWORD, "not-a-hash")).isFalse();
    assertThat(passwords.needsUpgrade(NODE_BCRYPT)).isTrue();
  }

  @Test
  void hashesWithArgon2idAndNeverStoresThePassword() {
    String hash = passwords.hash("Drafting-Table-42");
    assertThat(hash).startsWith("$argon2id$v=19$m=19456,t=2,p=1$").doesNotContain("Drafting");
    assertThat(passwords.matches("Drafting-Table-42", hash)).isTrue();
    assertThat(passwords.hash("Drafting-Table-42")).isNotEqualTo(hash);
    assertThat(passwords.needsUpgrade(hash)).isFalse();
  }

  @Test
  void refusesWeakPasswords() {
    assertThatThrownBy(() -> passwords.assertStrong("short", "asha@test.arcella", "Asha Rao")).isInstanceOf(AuthException.class).hasMessageContaining("10 characters");
    assertThatThrownBy(() -> passwords.assertStrong("password123", "asha@test.arcella", "Asha Rao")).hasMessageContaining("too common");
    assertThatThrownBy(() -> passwords.assertStrong("ashasecret-2026", "asha@test.arcella", "Asha Rao")).hasMessageContaining("email");
    assertThatThrownBy(() -> passwords.assertStrong("raoo-design-2026", "x@test.arcella", "Asha Raoo")).hasMessageContaining("name");
    passwords.assertStrong("Drafting-Table-42", "asha@test.arcella", "Asha Rao");
  }

  @Test
  void makesTheSameTotpCodesAsTheNodeBackend() {
    assertThat(Totp.codeAt("JBSWY3DPEHPK3PXP", 1000)).isEqualTo("120699");
    String secret = Totp.newSecret();
    assertThat(secret).hasSize(32).matches("[A-Z2-7]+");
    long now = System.currentTimeMillis();
    assertThat(Totp.matchStep(secret, Totp.codeAt(secret, now / 30_000), now)).isEqualTo(now / 30_000);
    assertThat(Totp.matchStep(secret, Totp.codeAt(secret, now / 30_000 + 5), now)).isNull();
  }
}
