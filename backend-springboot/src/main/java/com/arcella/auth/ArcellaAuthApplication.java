package com.arcella.auth;

import com.arcella.auth.config.NativeHints;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.context.annotation.ImportRuntimeHints;

/**
 * Arcella's authentication service. It owns credentials, sessions, refresh tokens, two-factor sign-in and Google
 * sign-in, and is called only by the Node backend (see security/InternalRequestFilter). There are no user accounts in
 * Spring Security's sense (see SecurityConfig#noUsers).
 */
@SpringBootApplication
@ConfigurationPropertiesScan
@ImportRuntimeHints(NativeHints.class)
public class ArcellaAuthApplication {
  public static void main(String[] args) {
    SpringApplication.run(ArcellaAuthApplication.class, args);
  }
}
