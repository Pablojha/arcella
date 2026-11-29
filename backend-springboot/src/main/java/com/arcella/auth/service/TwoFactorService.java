package com.arcella.auth.service;

import com.arcella.auth.audit.AuditService;
import com.arcella.auth.entity.UserAccount;
import com.arcella.auth.exception.AuthException;
import com.arcella.auth.security.Passwords;
import com.arcella.auth.security.Tokens;
import com.arcella.auth.security.Totp;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;

import static com.arcella.auth.util.Ids.oid;

/**
 * Two-factor sign-in with an authenticator app (TOTP), in the same stored form the Node backend used: the base32
 * secret, the last time step used (so a code works once), and 8 recovery codes kept as SHA-256 hashes, each usable
 * once. Arcella HQ requires it for staff.
 */
@Service
public class TwoFactorService {
  private static final SecureRandom RANDOM = new SecureRandom();

  private final MongoTemplate mongo;
  private final Accounts accounts;
  private final Passwords passwords;
  private final AuditService audit;

  public TwoFactorService(MongoTemplate mongo, Accounts accounts, Passwords passwords, AuditService audit) {
    this.mongo = mongo;
    this.accounts = accounts;
    this.passwords = passwords;
    this.audit = audit;
  }

  /** Starts set-up with a new secret; nothing changes until a code from the app confirms it. */
  public Map<String, String> setup(String userId) {
    UserAccount user = accounts.byId(userId);
    if (user.twoFactorOn()) throw new AuthException(409, "Two-factor sign-in is already on");
    String secret = Totp.newSecret();
    accounts.update(userId, new Update().set("twoFactor.pending", secret));
    return Map.of("secret", secret, "url", Totp.otpauthUrl(secret, user.email()));
  }

  /** Confirms set-up with a code from the app; returns the recovery codes, shown once. */
  public List<String> enable(String userId, String code) {
    UserAccount user = accounts.byId(userId);
    String secret = user.twoFactor() == null ? null : user.twoFactor().pending();
    if (secret == null) throw new AuthException(400, "Start the setup again");
    Long step = Totp.matchStep(secret, code, System.currentTimeMillis());
    if (step == null) throw new AuthException(400, "That code didn't match. Check the key in your app and try again.");
    List<String> recovery = new ArrayList<>();
    for (int index = 0; index < 8; index++) {
      byte[] bytes = new byte[4];
      RANDOM.nextBytes(bytes);
      String hex = HexFormat.of().formatHex(bytes);
      recovery.add(hex.substring(0, 4) + "-" + hex.substring(4));
    }
    accounts.update(userId, new Update().set("twoFactor", Map.of("enabled", true, "secret", secret, "lastStep", step, "recovery", recovery.stream().map(TwoFactorService::hashCode).toList())));
    audit.record(userId, "two_factor_on", null);
    return recovery;
  }

  public void disable(String userId, String password, String code) {
    UserAccount user = accounts.byId(userId);
    if (!user.hasPassword() || !passwords.matches(password, user.password())) throw new AuthException(400, "Your password is not right");
    if (!user.twoFactorOn() || !use(user, code)) throw new AuthException(400, "That code didn't work");
    accounts.update(userId, new Update().unset("twoFactor"));
    audit.record(userId, "two_factor_off", null);
  }

  /**
   * Checks an authenticator code (each works once) or a recovery code (each works once), using it up. Both updates are
   * conditional, so two simultaneous uses of the same code can't both succeed.
   */
  boolean use(UserAccount user, String code) {
    UserAccount.TwoFactor factor = user.twoFactor();
    if (code.matches("\\d{6}")) {
      Long step = Totp.matchStep(factor.secret(), code, System.currentTimeMillis());
      long last = factor.lastStep() == null ? 0 : factor.lastStep();
      if (step == null || step <= last) return false;
      Criteria unused = new Criteria().orOperator(Criteria.where("twoFactor.lastStep").lt(step), Criteria.where("twoFactor.lastStep").is(null));
      return mongo.updateFirst(Query.query(Criteria.where("_id").is(oid(user.id())).andOperator(unused)), new Update().set("twoFactor.lastStep", step), UserAccount.class).getModifiedCount() == 1;
    }
    String hash = hashCode(code);
    if (factor.recovery() == null || !factor.recovery().contains(hash)) return false;
    return mongo.updateFirst(Query.query(Criteria.where("_id").is(oid(user.id())).and("twoFactor.recovery").is(hash)), new Update().pull("twoFactor.recovery", hash), UserAccount.class).getModifiedCount() == 1;
  }

  static String hashCode(String code) {
    return Tokens.sha256(code.toLowerCase(Locale.ROOT));
  }
}
