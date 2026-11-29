package com.arcella.auth;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.security.servlet.UserDetailsServiceAutoConfiguration;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

/**
 * Arcella's authentication service. It owns credentials, sessions, refresh tokens, two-factor sign-in and Google
 * sign-in, and is called only by the Node backend (see security/InternalRequestFilter). There are no user accounts in
 * Spring Security's sense, so its default in-memory user is switched off.
 */
@SpringBootApplication(exclude = UserDetailsServiceAutoConfiguration.class)
@ConfigurationPropertiesScan
public class ArcellaAuthApplication {
  public static void main(String[] args) {
    SpringApplication.run(ArcellaAuthApplication.class, args);
  }
}
