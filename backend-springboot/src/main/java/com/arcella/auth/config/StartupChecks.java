package com.arcella.auth.config;

import jakarta.annotation.PostConstruct;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * Production refuses to start without its secrets rather than running insecurely: a strong shared secret for Node's
 * signatures and a fixed signing key (a temporary key would sign everyone out at each restart).
 */
@Component
@Profile("prod")
public class StartupChecks {
  private final AuthProperties properties;

  public StartupChecks(AuthProperties properties) {
    this.properties = properties;
  }

  @PostConstruct
  void check() {
    if (properties.internalSecret() == null || properties.internalSecret().length() < 32) throw new IllegalStateException("INTERNAL_AUTH_SECRET must be at least 32 characters in production");
    if (properties.jwt().privateKey() == null || properties.jwt().privateKey().isBlank()) throw new IllegalStateException("JWT_PRIVATE_KEY must be set in production");
  }
}
