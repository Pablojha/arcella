package com.arcella.auth.service;

import com.arcella.auth.audit.AuditService;
import com.arcella.auth.dto.AuthResult;
import com.arcella.auth.dto.ClientInfo;
import com.arcella.auth.dto.Requests.Register;
import com.arcella.auth.entity.UserAccount;
import com.arcella.auth.exception.AuthException;
import com.arcella.auth.security.Passwords;
import com.arcella.auth.security.Tokens;
import com.arcella.auth.service.SessionService.Session;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import org.bson.Document;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;

/**
 * Creating accounts and proving them: registration, email verification, password reset and password changes.
 *
 * Account enumeration: "resend code" and "forgot password" answer the same way whether or not the email exists.
 * Registration necessarily reveals that a verified email is taken (as every sign-up form does), but never lets
 * anyone take over an account: an unverified one is only refreshed for whoever proves the inbox with the code.
 */
@Service
public class AccountService {
  private final Accounts accounts;
  private final Passwords passwords;
  private final CodeService codes;
  private final SessionService sessions;
  private final Tokens tokens;
  private final AuditService audit;

  public AccountService(Accounts accounts, Passwords passwords, CodeService codes, SessionService sessions, Tokens tokens, AuditService audit) {
    this.accounts = accounts;
    this.passwords = passwords;
    this.codes = codes;
    this.sessions = sessions;
    this.tokens = tokens;
    this.audit = audit;
  }

  public AuthResult register(Register request, ClientInfo client) {
    if (accounts.signupsPaused()) throw new AuthException(503, "New sign-ups are paused for a short while. Please try again later.");
    String email = Accounts.normalEmail(request.email());
    passwords.assertStrong(request.password(), email, request.name());
    UserAccount existing = accounts.byEmail(email);
    if (existing != null && (existing.verified() || !codes.codesOn())) throw new AuthException(409, "An account with this email already exists. Try logging in.");
    String username = request.username() == null || request.username().isBlank() ? null : request.username().trim().toLowerCase();
    if (username != null && (existing == null || !username.equals(existing.username())) && accounts.usernameTaken(username)) throw new AuthException(409, "That username is taken. Try another.");
    String hash = passwords.hash(request.password());
    if (existing == null) {
      accounts.insert(new Document("name", request.name().trim()).append("email", email).append("username", username != null ? username : accounts.newUsername(request.name()))
          .append("password", hash).append("passwordSet", true).append("type", request.type()).append("emailVerified", false)
          .append("role", "user").append("isAdmin", false).append("status", "active").append("termsAcceptedAt", new Date()));
    } else {
      Update update = new Update().set("name", request.name().trim()).set("password", hash).set("passwordSet", true).set("type", request.type()).set("termsAcceptedAt", Instant.now());
      if (username != null) update.set("username", username);
      accounts.update(existing.id(), update);
    }
    UserAccount user = accounts.byEmail(email);
    audit.record(user.id(), "register", client);
    return codes.codesOn() ? verificationStep(user) : AuthResult.of(sessions.start(user, client));
  }

  /** Confirms the email with its code, then signs the member in (and grants admin to ADMIN_EMAIL addresses). */
  public AuthResult verifyEmail(String email, String code, ClientInfo client) {
    UserAccount user = accounts.byEmail(email);
    if (user == null) throw new AuthException(404, "Account not found");
    if (user.verified()) throw new AuthException(400, "This email is already verified. Please log in.");
    codes.check(user.email(), "signup", code);
    accounts.update(user.id(), new Update().set("emailVerified", true));
    user = accounts.byId(user.id());
    accounts.grantAdminIfListed(user);
    audit.record(user.id(), "email_verified", client);
    Accounts.assertUsable(user);
    return AuthResult.of(sessions.start(user, client));
  }

  /** Same answer whether or not the account exists, or a code went out moments ago (not re-sent within 30 seconds). */
  public CodeService.Sent resendSignupCode(String email) {
    UserAccount user = accounts.byEmail(email);
    return user != null && !user.verified() ? codes.send(user.email(), "signup") : new CodeService.Sent(false, null);
  }

  /** Same answer whether or not the account exists, so the form can't be used to find out who is a member. */
  public CodeService.Sent forgotPassword(String email) {
    if (!codes.codesOn()) throw new AuthException(503, "Password reset by email is not set up yet. Please contact an admin.");
    UserAccount user = accounts.byEmail(email);
    return user != null ? codes.send(user.email(), "reset") : new CodeService.Sent(false, null);
  }

  /**
   * A correct code proves the inbox, so it also confirms the email. Every session ends, the code can't be used again,
   * and earlier access tokens stop working (passwordChangedAt). Two-factor stays on: the reset proves the inbox, not
   * the phone.
   */
  public AuthResult resetPassword(String email, String code, String password, ClientInfo client) {
    UserAccount user = accounts.byEmail(email);
    // The new password is checked before the code is used up, so a weak choice doesn't cost the member their code.
    passwords.assertStrong(password, Accounts.normalEmail(email), user == null ? null : user.name());
    codes.check(Accounts.normalEmail(email), "reset", code);
    if (user == null) throw new AuthException(404, "Account not found");
    accounts.update(user.id(), new Update().set("password", passwords.hash(password)).set("passwordSet", true).set("emailVerified", true).set("passwordChangedAt", Instant.now()));
    List<String> signedOut = sessions.endAll(user.id(), null);
    audit.record(user.id(), "password_reset", client);
    user = accounts.byId(user.id());
    accounts.grantAdminIfListed(user);
    Accounts.assertUsable(user);
    if (user.twoFactorOn()) return AuthResult.twoFactor(tokens.ticket(user.id()));
    return AuthResult.of(sessions.start(user, client).withSignedOut(signedOut));
  }

  /**
   * Changes the password after checking the current one. Every other device is signed out; this one stays signed
   * in with fresh tokens. Members who joined with Google and have no password yet set their first one here.
   */
  public Session changePassword(String userId, String sid, String current, String next, ClientInfo client) {
    UserAccount user = accounts.byId(userId);
    if (user.hasPassword() && !passwords.matches(current, user.password())) throw new AuthException(400, "Your current password is not right");
    passwords.assertStrong(next, user.email(), user.name());
    accounts.update(userId, new Update().set("password", passwords.hash(next)).set("passwordSet", true).set("passwordChangedAt", Instant.now()));
    List<String> signedOut = sessions.endAll(userId, sid);
    audit.record(userId, "password_changed", client);
    return sessions.reissue(userId, sid).withSignedOut(signedOut);
  }

  /** Confirms the member's password before a destructive action in Node (such as deleting the account). */
  public void confirmPassword(String userId, String password) {
    UserAccount user = accounts.byId(userId);
    if (!user.hasPassword() || !passwords.matches(password, user.password())) throw new AuthException(400, "That password is not right");
  }

  private AuthResult verificationStep(UserAccount user) {
    return AuthResult.verify(user.email(), codes.send(user.email(), "signup").devCode());
  }
}
