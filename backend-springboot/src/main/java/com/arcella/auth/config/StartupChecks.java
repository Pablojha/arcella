package com.arcella.auth.config;

import jakarta.annotation.PostConstruct;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

/**
 * Production refuses to start without its secrets rather than running insecurely: a strong shared secret for Node's
 * signatures and a signing key it was given (a temporary key would sign everyone out at each restart).
 *
 * The profile is checked when the service starts, not with {@code @Profile}: a native build fixes profile conditions
 * when it is compiled, and these checks must hold for whichever profile the binary is started with.
 */
@Component
public class StartupChecks {
  private final AuthProperties properties;
  private final Environment environment;

  public StartupChecks(AuthProperties properties, Environment environment) {
    this.properties = properties;
    this.environment = environment;
  }

  @PostConstruct
  void check() {
    if (!environment.acceptsProfiles(Profiles.of("prod"))) return;
    if (properties.internalSecret() == null || properties.internalSecret().length() < 32) throw new IllegalStateException("INTERNAL_AUTH_SECRET must be at least 32 characters in production");
    if (properties.jwt().privateKey() == null || properties.jwt().privateKey().isBlank()) throw new IllegalStateException("JWT_PRIVATE_KEY must be set in production");
    if (properties.devCodes()) throw new IllegalStateException("Codes must never be shown on screen in production");
  }
}
