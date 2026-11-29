package com.arcella.auth.exception;

/**
 * A deliberate answer to Node: an HTTP status, a message safe to show the member, and optionally a machine-readable
 * `code` (for example `two_factor_required` or `no_account`) that Node turns into the right screen.
 */
public class AuthException extends RuntimeException {
  private final int status;
  private final String code;

  public AuthException(int status, String message) {
    this(status, message, null);
  }

  public AuthException(int status, String message, String code) {
    super(message);
    this.status = status;
    this.code = code;
  }

  public int status() {
    return status;
  }

  public String code() {
    return code;
  }
}
