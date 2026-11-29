package com.arcella.auth.entity;

import java.time.Instant;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;
import org.springframework.data.mongodb.core.mapping.Field;
import org.springframework.data.mongodb.core.mapping.FieldType;

/**
 * The other documents this service reads. Collection names and fields match what the Node backend's Mongoose models
 * already use (devices, loginevents, otps), plus three that are new with this service. New documents are written as
 * BSON (see the services), so ids and dates are stored exactly as Mongoose expects.
 */
public final class Records {
  private Records() {}

  /** A signed-in device (Node's Device). Its id is the `sid` in access tokens; deleting it signs the device out. */
  @Document("devices")
  public record Device(@Id String id, @Field(targetType = FieldType.OBJECT_ID) String user, String agent, String ip, Instant lastSeenAt, Instant createdAt) {}

  /** One sign-in attempt (Node's LoginEvent): members see them, and failures drive the temporary lockout. */
  @Document("loginevents")
  public record LoginEvent(@Id String id, @Field(targetType = FieldType.OBJECT_ID) String user, Boolean ok, String reason, String agent, Instant createdAt) {}

  /** One live 6-digit code per email and purpose (Node's Otp), stored only as a SHA-256 hash. */
  @Document("otps")
  public record Otp(@Id String id, String email, String purpose, String codeHash, Integer attempts, Instant sentAt, Instant expiresAt) {}

  /**
   * A refresh token, stored only as its SHA-256 hash. Each use replaces it with a new one (`usedAt` is set); using
   * an old one again means it was stolen, so its device is signed out.
   */
  @Document("refreshtokens")
  public record RefreshToken(@Id String id, String tokenHash, @Field(targetType = FieldType.OBJECT_ID) String user, @Field(targetType = FieldType.OBJECT_ID) String device, Instant expiresAt, Instant usedAt) {}

  /** A Google sign-in in progress: the state (hashed), PKCE verifier and nonce, kept 10 minutes and used once. */
  @Document("oauthstates")
  public record OAuthState(@Id String id, String stateHash, String verifier, String nonce, String intent, String userId, Boolean acceptTerms, String next, Instant createdAt) {}
}
