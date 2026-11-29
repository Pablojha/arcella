package com.arcella.auth.config;

import java.util.Arrays;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** Everything under `arcella:` in application.yml, all of it from environment variables. */
@ConfigurationProperties("arcella")
public record AuthProperties(
    String internalSecret,
    String adminEmails,
    String mailFrom,
    boolean devCodes,
    boolean pwnedCheck,
    Jwt jwt,
    int refreshDays,
    Google google) {

  public record Jwt(String issuer, String audience, String privateKey, int accessMinutes) {}

  public record Google(String clientId, String clientSecret, String redirectUri, String authorizationUri, String tokenUri, String jwksUri, List<String> issuers) {
    public boolean configured() {
      return notBlank(clientId) && notBlank(clientSecret) && notBlank(redirectUri);
    }
  }

  /** Addresses that become super admins once their owner proves them with a code (same rule as before). */
  public List<String> adminEmailList() {
    return adminEmails == null ? List.of() : Arrays.stream(adminEmails.split(",")).map(String::trim).map(String::toLowerCase).filter(email -> !email.isEmpty()).toList();
  }

  static boolean notBlank(String value) {
    return value != null && !value.isBlank();
  }
}
