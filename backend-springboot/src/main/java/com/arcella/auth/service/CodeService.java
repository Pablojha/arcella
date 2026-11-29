package com.arcella.auth.service;

import com.arcella.auth.config.AuthProperties;
import com.arcella.auth.entity.Records.Otp;
import com.arcella.auth.exception.AuthException;
import com.arcella.auth.security.Tokens;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;

/**
 * One-time 6-digit codes for verifying an email and resetting a password, in the same `otps` collection and format
 * the Node backend used.
 *
 * Security: codes come from a CSPRNG and are stored only as SHA-256 hashes. One live code per email and purpose;
 * a new one replaces the old. They expire after 10 minutes, work once, and allow 5 wrong tries before a new code is
 * needed, which makes guessing a 6-digit code impractical. A code can't be re-sent within 30 seconds.
 */
@Service
public class CodeService {
  private static final Duration TTL = Duration.ofMinutes(10);
  private static final Duration RESEND_AFTER = Duration.ofSeconds(30);
  private static final int MAX_ATTEMPTS = 5;
  private static final SecureRandom RANDOM = new SecureRandom();
  private static final Map<String, String> INTROS = Map.of(
      "signup", "Use this code to verify your email and finish creating your Arcella account:",
      "reset", "Use this code to choose a new password for your Arcella account:");

  private final MongoTemplate mongo;
  private final MailService mail;
  private final boolean devCodes;

  public CodeService(MongoTemplate mongo, MailService mail, AuthProperties properties) {
    this.mongo = mongo;
    this.mail = mail;
    this.devCodes = properties.devCodes();
  }

  /** What happened: `recent` (nothing sent, one went out under 30 s ago) or, in development without email, the code. */
  public record Sent(boolean recent, String devCode) {}

  /** New accounts confirm their email whenever a code can reach them (always in development, where it's shown). */
  public boolean codesOn() {
    return mail.configured() || devCodes;
  }

  public Sent send(String email, String purpose) {
    Instant now = Instant.now();
    if (mongo.exists(Query.query(Criteria.where("email").is(email).and("purpose").is(purpose).and("sentAt").gt(now.minus(RESEND_AFTER))), Otp.class)) return new Sent(true, null);
    String code = String.valueOf(100_000 + RANDOM.nextInt(900_000));
    Update update = new Update().set("codeHash", Tokens.sha256(code)).set("attempts", 0).set("sentAt", now).set("expiresAt", now.plus(TTL));
    mongo.upsert(Query.query(Criteria.where("email").is(email).and("purpose").is(purpose)), update, Otp.class);
    if (mail.send(email, code + " is your Arcella code", INTROS.get(purpose) + "\n\n" + code + "\n\nIt works for 10 minutes. If you didn't ask for it, you can ignore this email.")) return new Sent(false, null);
    if (!devCodes) throw new AuthException(503, "Email is not set up yet, so we could not send your code. Please try again later.");
    return new Sent(false, code);
  }

  /** Accepts a correct, unexpired code once; wrong codes count towards the limit of 5. */
  public void check(String email, String purpose, String code) {
    Query query = Query.query(Criteria.where("email").is(email).and("purpose").is(purpose));
    Otp otp = mongo.findOne(query, Otp.class);
    if (otp == null || otp.expiresAt().isBefore(Instant.now())) throw new AuthException(400, "This code has expired. Please request a new one.");
    if (otp.attempts() >= MAX_ATTEMPTS) throw new AuthException(429, "Too many wrong attempts. Please request a new code.");
    if (!otp.codeHash().equals(Tokens.sha256(code))) {
      Otp counted = mongo.findAndModify(query, new Update().inc("attempts", 1), FindAndModifyOptions.options().returnNew(true), Otp.class);
      int left = MAX_ATTEMPTS - (counted == null ? MAX_ATTEMPTS : counted.attempts());
      throw new AuthException(400, left > 0 ? "That code is not right. " + left + " attempt" + (left == 1 ? "" : "s") + " left." : "Too many wrong attempts. Please request a new code.");
    }
    // Deleting by the hash too means two simultaneous correct submissions can't both succeed.
    if (mongo.remove(Query.query(Criteria.where("_id").is(otp.id()).and("codeHash").is(otp.codeHash())), Otp.class).getDeletedCount() != 1) {
      throw new AuthException(400, "This code has expired. Please request a new one.");
    }
  }
}
