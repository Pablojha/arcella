package com.arcella.auth.entity;

import java.time.Instant;
import java.util.List;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;

/**
 * The credential side of a member in the shared `users` collection, the one identity both services use. The Node
 * backend owns every other field (profile, memberships, roles…). This service never saves whole documents: it changes
 * only the fields below, with field-level updates, so it can't overwrite anything Node wrote.
 */
@Document("users")
public record UserAccount(
    @Id String id,
    String name,
    String username,
    String email,
    Boolean emailVerified,
    String password,
    // False for accounts made with Google, which have no password of their own until the member sets one.
    Boolean passwordSet,
    String googleId,
    String role,
    String status,
    Instant suspendedUntil,
    String statusReason,
    TwoFactor twoFactor,
    Instant passwordChangedAt,
    Instant signedOutAt) {

  public record TwoFactor(Boolean enabled, String secret, String pending, Long lastStep, List<String> recovery) {
    public boolean on() {
      return Boolean.TRUE.equals(enabled);
    }
  }

  public boolean verified() {
    return Boolean.TRUE.equals(emailVerified);
  }

  public boolean hasPassword() {
    return !Boolean.FALSE.equals(passwordSet);
  }

  public boolean twoFactorOn() {
    return twoFactor != null && twoFactor.on();
  }

  /** Why the account can't be used right now (suspended or banned), or null: the same wording Node uses. */
  public String blockedReason() {
    String why = statusReason == null ? "" : " Reason: " + statusReason;
    if ("banned".equals(status)) return "This account has been banned." + why;
    if ("suspended".equals(status) && suspendedUntil != null && suspendedUntil.isAfter(Instant.now())) return "This account is suspended until " + suspendedUntil + "." + why;
    return null;
  }
}
