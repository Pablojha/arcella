package com.arcella.auth.dto;

import com.arcella.auth.service.SessionService.Session;
import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * The outcome of a sign-in step, one of: a `session`; `verify` (the email needs its code first, with `devCode` in
 * development); or `twoFactor` with a short-lived `ticket` for the authenticator-code step.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AuthResult(Session session, Boolean verify, String email, String devCode, Boolean twoFactor, String ticket) {
  public static AuthResult of(Session session) {
    return new AuthResult(session, null, null, null, null, null);
  }

  public static AuthResult verify(String email, String devCode) {
    return new AuthResult(null, true, email, devCode, null, null);
  }

  public static AuthResult twoFactor(String ticket) {
    return new AuthResult(null, null, null, null, true, ticket);
  }
}
