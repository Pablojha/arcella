package com.arcella.auth.service;

import com.arcella.auth.config.AuthProperties;
import com.arcella.auth.entity.UserAccount;
import com.arcella.auth.exception.AuthException;
import java.security.SecureRandom;
import java.text.Normalizer;
import java.time.Instant;
import java.util.Locale;
import org.bson.Document;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Component;

import static com.arcella.auth.util.Ids.oid;

/** Small shared reads and writes on the `users` collection, all field-level so Node's fields are never touched. */
@Component
public class Accounts {
  private static final String BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";
  private static final SecureRandom RANDOM = new SecureRandom();

  private final MongoTemplate mongo;
  private final AuthProperties properties;

  public Accounts(MongoTemplate mongo, AuthProperties properties) {
    this.mongo = mongo;
    this.properties = properties;
  }

  public UserAccount byId(String id) {
    UserAccount user = mongo.findById(oid(id), UserAccount.class);
    if (user == null) throw new AuthException(404, "Account not found");
    return user;
  }

  public UserAccount byEmail(String email) {
    return mongo.findOne(Query.query(Criteria.where("email").is(normalEmail(email))), UserAccount.class);
  }

  /** Sign-in accepts an email address or a username. */
  public UserAccount byIdentifier(String identifier) {
    String value = identifier.trim().toLowerCase(Locale.ROOT);
    return mongo.findOne(Query.query(Criteria.where(value.contains("@") ? "email" : "username").is(value)), UserAccount.class);
  }

  public void update(String id, Update update) {
    mongo.updateFirst(Query.query(Criteria.where("_id").is(oid(id))), update.set("updatedAt", Instant.now()), UserAccount.class);
  }

  /** A new member's document with the fields Mongoose would set; the rest get their defaults when Node reads it. */
  public void insert(Document user) {
    Instant now = Instant.now();
    mongo.insert(user.append("createdAt", java.util.Date.from(now)).append("updatedAt", java.util.Date.from(now)), "users");
  }

  /** Admin rights come from ADMIN_EMAIL, but only for an address its owner proved (same rule as before). */
  public void grantAdminIfListed(UserAccount user) {
    if (user.verified() && !"super_admin".equals(user.role()) && properties.adminEmailList().contains(user.email())) {
      update(user.id(), new Update().set("role", "super_admin").set("isAdmin", true));
    }
  }

  /** Suspended and banned members get the reason instead of a session (only after their password proved it's them). */
  public static void assertUsable(UserAccount user) {
    String blocked = user.blockedReason();
    if (blocked != null) throw new AuthException(403, blocked, "account_blocked");
  }

  /** Whether HQ switched new sign-ups off (the `signups_paused` switch in `featureflags`). */
  public boolean signupsPaused() {
    return mongo.exists(Query.query(Criteria.where("key").is("signups_paused").and("enabled").is(true)), "featureflags");
  }

  public boolean usernameTaken(String username) {
    return mongo.exists(Query.query(Criteria.where("username").is(username)), UserAccount.class);
  }

  /** "Asha Rao" becomes "asha-rao-x7k2", as the Node backend made usernames, retried until unused. */
  public String newUsername(String name) {
    String slug = Normalizer.normalize(name.toLowerCase(Locale.ROOT), Normalizer.Form.NFKD).replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
    slug = slug.isEmpty() ? "member" : slug.substring(0, Math.min(50, slug.length()));
    while (true) {
      StringBuilder candidate = new StringBuilder(slug).append('-');
      for (int index = 0; index < 4; index++) candidate.append(BASE36.charAt(RANDOM.nextInt(BASE36.length())));
      if (!usernameTaken(candidate.toString())) return candidate.toString();
    }
  }

  public static String normalEmail(String email) {
    return email == null ? null : email.trim().toLowerCase(Locale.ROOT);
  }
}
