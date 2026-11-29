package com.arcella.auth.service;

import com.arcella.auth.audit.AuditService;
import com.arcella.auth.dto.AuthResult;
import com.arcella.auth.dto.ClientInfo;
import com.arcella.auth.entity.Records.LoginEvent;
import com.arcella.auth.entity.UserAccount;
import com.arcella.auth.exception.AuthException;
import com.arcella.auth.security.Passwords;
import com.arcella.auth.security.Tokens;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import org.bson.Document;
import org.bson.types.ObjectId;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;

/**
 * Signing in with an email or username and a password, then (if it's on) an authenticator or recovery code.
 *
 * Brute force: besides Node's per-IP limit, an account refuses sign-in after 5 wrong passwords or codes within 15
 * minutes, counted since the last success. The lock lifts by itself (a permanent lock would let anyone lock
 * members out), and a password reset is always a way in. Every attempt is recorded in `loginevents`.
 *
 * Enumeration: a wrong email and a wrong password get the same answer, and an unknown account still costs one
 * password hash, so response times don't reveal which accounts exist.
 */
@Service
public class LoginService {
  private static final int MAX_FAILURES = 5;
  private static final Duration LOCK = Duration.ofMinutes(15);
  private static final String WRONG = "Wrong email, username or password";

  private final MongoTemplate mongo;
  private final Accounts accounts;
  private final Passwords passwords;
  private final CodeService codes;
  private final SessionService sessions;
  private final TwoFactorService twoFactor;
  private final Tokens tokens;
  private final AuditService audit;
  private final String decoy;

  public LoginService(MongoTemplate mongo, Accounts accounts, Passwords passwords, CodeService codes, SessionService sessions, TwoFactorService twoFactor, Tokens tokens, AuditService audit) {
    this.mongo = mongo;
    this.accounts = accounts;
    this.passwords = passwords;
    this.codes = codes;
    this.sessions = sessions;
    this.twoFactor = twoFactor;
    this.tokens = tokens;
    this.audit = audit;
    this.decoy = passwords.hash(Tokens.randomToken(16));
  }

  public AuthResult login(String identifier, String password, ClientInfo client) {
    UserAccount user = accounts.byIdentifier(identifier);
    if (user == null) {
      passwords.matches(password, decoy);
      throw new AuthException(401, WRONG);
    }
    assertNotLocked(user, client);
    if (!user.hasPassword() || !passwords.matches(password, user.password())) {
      recordFailure(user, client, "password");
      throw new AuthException(401, WRONG);
    }
    if (passwords.needsUpgrade(user.password())) accounts.update(user.id(), new Update().set("password", passwords.hash(password)));
    Accounts.assertUsable(user);
    if (codes.codesOn() && !user.verified()) return AuthResult.verify(user.email(), codes.send(user.email(), "signup").devCode());
    accounts.grantAdminIfListed(user);
    if (user.twoFactorOn()) return AuthResult.twoFactor(tokens.ticket(user.id()));
    return AuthResult.of(sessions.start(user, client));
  }

  /** The second step: the ticket from `login` (5 minutes) and a code from the app or a recovery code. */
  public AuthResult twoFactorLogin(String ticket, String code, ClientInfo client) {
    UserAccount user = accounts.byId(tokens.ticketUser(ticket));
    assertNotLocked(user, client);
    if (!user.twoFactorOn() || !twoFactor.use(user, code)) {
      recordFailure(user, client, "two_factor");
      throw new AuthException(401, "That code didn't work. Check your authenticator app and try again.");
    }
    Accounts.assertUsable(user);
    return AuthResult.of(sessions.start(user, client));
  }

  void assertNotLocked(UserAccount user, ClientInfo client) {
    ObjectId id = new ObjectId(user.id());
    Instant since = Instant.now().minus(LOCK);
    LoginEvent lastOk = mongo.findOne(Query.query(Criteria.where("user").is(id).and("ok").is(true).and("createdAt").gte(since)).with(Sort.by(Sort.Direction.DESC, "_id")), LoginEvent.class);
    Criteria failures = Criteria.where("user").is(id).and("ok").is(false).and("reason").ne("locked").and("createdAt").gte(since);
    if (lastOk != null) failures = failures.and("_id").gt(new ObjectId(lastOk.id()));
    if (mongo.count(Query.query(failures), LoginEvent.class) < MAX_FAILURES) return;
    insertEvent(id, client, "locked");
    audit.record(user.id(), "account_locked", client);
    throw new AuthException(429, "Too many failed sign-ins. Try again in 15 minutes, or reset your password.", "locked");
  }

  private void recordFailure(UserAccount user, ClientInfo client, String reason) {
    insertEvent(new ObjectId(user.id()), client, reason);
  }

  private void insertEvent(ObjectId user, ClientInfo client, String reason) {
    mongo.insert(new Document("user", user).append("ok", false).append("reason", reason).append("agent", client.agent()).append("ip", client.ip()).append("createdAt", new Date()), "loginevents");
  }
}
