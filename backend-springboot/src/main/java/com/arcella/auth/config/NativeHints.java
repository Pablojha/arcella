package com.arcella.auth.config;

import org.springframework.aot.hint.RuntimeHints;
import org.springframework.aot.hint.RuntimeHintsRegistrar;

/**
 * What a native build can't discover on its own: files the service reads from its classpath. (Everything Spring wires
 * up, such as controllers, settings and stored records, is found by the build's ahead-of-time processing.)
 */
public class NativeHints implements RuntimeHintsRegistrar {
  @Override
  public void registerHints(RuntimeHints hints, ClassLoader classLoader) {
    // security/Passwords: the list of common passwords new passwords are checked against.
    hints.resources().registerPattern("common-passwords.txt");
  }
}
