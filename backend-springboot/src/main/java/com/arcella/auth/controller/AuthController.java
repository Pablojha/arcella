package com.arcella.auth.controller;

import com.arcella.auth.dto.AuthResult;
import com.arcella.auth.dto.ClientInfo;
import com.arcella.auth.dto.Requests;
import com.arcella.auth.entity.Records.Device;
import com.arcella.auth.entity.Records.LoginEvent;
import com.arcella.auth.oauth.GoogleService;
import com.arcella.auth.security.Tokens;
import com.arcella.auth.service.AccountService;
import com.arcella.auth.service.CodeService;
import com.arcella.auth.service.LoginService;
import com.arcella.auth.service.SessionService;
import com.arcella.auth.service.SessionService.Session;
import com.arcella.auth.service.TwoFactorService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * The service's API, for the Node backend only (every request must carry Node's signature, see
 * InternalRequestFilter). Node is the browser's single entry point: it turns sessions from here into HttpOnly
 * cookies and enforces CSRF. Member ids in paths come from the session Node already verified, never from the browser.
 * Contracts are documented in docs/API_DOCUMENTATION.md.
 */
@RestController
@RequestMapping("/internal/auth")
public class AuthController {
  private final AccountService accounts;
  private final LoginService logins;
  private final SessionService sessions;
  private final TwoFactorService twoFactor;
  private final GoogleService google;
  private final Tokens tokens;

  public AuthController(AccountService accounts, LoginService logins, SessionService sessions, TwoFactorService twoFactor, GoogleService google, Tokens tokens) {
    this.accounts = accounts;
    this.logins = logins;
    this.sessions = sessions;
    this.twoFactor = twoFactor;
    this.google = google;
    this.tokens = tokens;
  }

  /** The public key set Node uses to check access tokens. */
  @GetMapping("/keys")
  Map<String, Object> keys() {
    return tokens.publicKeys();
  }

  @PostMapping("/register")
  @ResponseStatus(HttpStatus.CREATED)
  AuthResult register(@Valid @RequestBody Requests.Register body) {
    return accounts.register(body, client(body.client()));
  }

  @PostMapping("/verify-email")
  AuthResult verifyEmail(@Valid @RequestBody Requests.VerifyEmail body) {
    return accounts.verifyEmail(body.email(), body.code(), client(body.client()));
  }

  @PostMapping("/resend-code")
  Map<String, Object> resend(@Valid @RequestBody Requests.EmailOnly body) {
    return sent(accounts.resendSignupCode(body.email()));
  }

  @PostMapping("/login")
  AuthResult login(@Valid @RequestBody Requests.Login body) {
    return logins.login(body.identifier(), body.password(), client(body.client()));
  }

  @PostMapping("/2fa/login")
  AuthResult twoFactorLogin(@Valid @RequestBody Requests.TwoFactorLogin body) {
    return logins.twoFactorLogin(body.ticket(), body.code(), client(body.client()));
  }

  @PostMapping("/refresh")
  Session refresh(@Valid @RequestBody Requests.Refresh body) {
    return sessions.refresh(body.refreshToken(), client(body.client()));
  }

  /** Ends this device's session, by its refresh token (normal sign-out) or its id. */
  @PostMapping("/logout")
  Map<String, Object> logout(@Valid @RequestBody Requests.Logout body) {
    String device = body.refreshToken() == null ? body.sid() : sessions.endByRefreshToken(body.refreshToken());
    if (body.refreshToken() == null) sessions.end(body.sid());
    return Map.of("signedOut", device == null ? List.of() : List.of(device));
  }

  @PostMapping("/forgot")
  Map<String, Object> forgot(@Valid @RequestBody Requests.EmailOnly body) {
    return sent(accounts.forgotPassword(body.email()));
  }

  @PostMapping("/reset")
  AuthResult reset(@Valid @RequestBody Requests.Reset body) {
    return accounts.resetPassword(body.email(), body.code(), body.password(), client(body.client()));
  }

  @PostMapping("/users/{userId}/password")
  Session changePassword(@PathVariable String userId, @Valid @RequestBody Requests.ChangePassword body) {
    return accounts.changePassword(userId, body.sid(), body.current(), body.password(), client(body.client()));
  }

  @PostMapping("/users/{userId}/confirm-password")
  Map<String, Object> confirmPassword(@PathVariable String userId, @Valid @RequestBody Requests.ConfirmPassword body) {
    accounts.confirmPassword(userId, body.password());
    return Map.of("ok", true);
  }

  @GetMapping("/users/{userId}/sessions")
  List<Device> sessions(@PathVariable String userId) {
    return sessions.devices(userId);
  }

  @DeleteMapping("/users/{userId}/sessions/{deviceId}")
  Map<String, Object> endSession(@PathVariable String userId, @PathVariable String deviceId) {
    sessions.endOwn(userId, deviceId);
    return Map.of("signedOut", List.of(deviceId));
  }

  /** Signs out every other device (`sid` is kept), or all of them without a `sid`. */
  @PostMapping("/users/{userId}/sessions/end-others")
  Map<String, Object> endOthers(@PathVariable String userId, @Valid @RequestBody Requests.Sid body) {
    return Map.of("signedOut", sessions.endAll(userId, body.sid()));
  }

  @GetMapping("/users/{userId}/history")
  List<LoginEvent> history(@PathVariable String userId) {
    return sessions.history(userId);
  }

  @PostMapping("/users/{userId}/2fa/setup")
  Map<String, String> setupTwoFactor(@PathVariable String userId) {
    return twoFactor.setup(userId);
  }

  @PostMapping("/users/{userId}/2fa/enable")
  Map<String, Object> enableTwoFactor(@PathVariable String userId, @Valid @RequestBody Requests.Code body) {
    return Map.of("recoveryCodes", twoFactor.enable(userId, body.code()));
  }

  @PostMapping("/users/{userId}/2fa/disable")
  Map<String, Object> disableTwoFactor(@PathVariable String userId, @Valid @RequestBody Requests.DisableTwoFactor body) {
    twoFactor.disable(userId, body.password(), body.code());
    return Map.of("ok", true);
  }

  @PostMapping("/google/start")
  Map<String, String> googleStart(@Valid @RequestBody Requests.GoogleStart body) {
    return google.start(body.intent(), body.userId(), body.acceptTerms(), body.next());
  }

  @PostMapping("/google/callback")
  GoogleService.Outcome googleCallback(@Valid @RequestBody Requests.GoogleCallback body) {
    return google.callback(body.state(), body.code(), client(body.client()));
  }

  @DeleteMapping("/users/{userId}/google")
  Map<String, Object> googleUnlink(@PathVariable String userId) {
    google.unlink(userId);
    return Map.of("ok", true);
  }

  private static ClientInfo client(ClientInfo client) {
    return client == null ? ClientInfo.UNKNOWN : client;
  }

  private static Map<String, Object> sent(CodeService.Sent sent) {
    return sent.devCode() == null ? Map.of("ok", true) : Map.of("ok", true, "devCode", sent.devCode());
  }
}
