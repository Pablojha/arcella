package com.arcella.auth.service;

import com.arcella.auth.audit.AuditService;
import com.arcella.auth.config.AuthProperties;
import com.arcella.auth.dto.ClientInfo;
import com.arcella.auth.entity.Records.Device;
import com.arcella.auth.entity.Records.LoginEvent;
import com.arcella.auth.entity.Records.RefreshToken;
import com.arcella.auth.entity.UserAccount;
import com.arcella.auth.exception.AuthException;
import com.arcella.auth.security.Tokens;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Map;
import org.bson.Document;
import org.bson.types.ObjectId;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Service;

import static com.arcella.auth.util.Ids.oid;

/**
 * Sessions: one per signed-in device, in the `devices` collection the Node backend already uses (so the device list,
 * "sign out this device" and instant revocation keep working).
 *
 * A session is a short-lived access token plus a refresh token. Refreshing rotates the refresh token: the old one is
 * marked used and a new one issued. If a used token is presented again, it was copied by someone else, so the whole
 * device session ends (refresh-token reuse detection). A 10-second grace window covers two browser tabs refreshing at
 * the same moment, which is normal and must not sign the member out.
 */
@Service
public class SessionService {
  private static final Duration REUSE_GRACE = Duration.ofSeconds(10);
  private static final int MAX_DEVICES = 20;

  private final MongoTemplate mongo;
  private final Tokens tokens;
  private final AuditService audit;
  private final Duration refreshLifetime;

  public SessionService(MongoTemplate mongo, Tokens tokens, AuditService audit, AuthProperties properties) {
    this.mongo = mongo;
    this.tokens = tokens;
    this.audit = audit;
    this.refreshLifetime = Duration.ofDays(properties.refreshDays());
  }

  /**
   * What Node needs to set the cookies: the tokens, when they expire, the device, whether it's a device not seen in
   * the last 200 sign-ins (Node then sends the "new sign-in" notice), and any devices that were signed out.
   */
  public record Session(String accessToken, Instant accessExpiresAt, String refreshToken, Instant refreshExpiresAt, String sid, String userId, boolean newDevice, List<String> signedOut) {
    public Session withSignedOut(List<String> devices) {
      return new Session(accessToken, accessExpiresAt, refreshToken, refreshExpiresAt, sid, userId, newDevice, devices);
    }
  }

  /** A successful sign-in: records it, registers the device and issues its tokens. */
  public Session start(UserAccount user, ClientInfo client) {
    ObjectId userId = new ObjectId(user.id());
    List<String> seen = mongo.find(Query.query(Criteria.where("user").is(userId).and("ok").is(true)).limit(200), LoginEvent.class).stream().map(LoginEvent::agent).toList();
    boolean newDevice = !seen.isEmpty() && !seen.contains(client.agent());
    Date now = new Date();
    Document device = new Document("user", userId).append("agent", client.agent()).append("ip", client.ip()).append("lastSeenAt", now).append("createdAt", now).append("updatedAt", now);
    mongo.insert(device, "devices");
    mongo.insert(new Document("user", userId).append("ok", true).append("agent", client.agent()).append("ip", client.ip()).append("createdAt", now), "loginevents");
    trimDevices(userId);
    String sid = device.getObjectId("_id").toHexString();
    return issue(user.id(), sid, newDevice);
  }

  /** Swaps a refresh token for a new pair (see the class comment for reuse detection). */
  public Session refresh(String refreshToken, ClientInfo client) {
    String hash = Tokens.sha256(refreshToken);
    RefreshToken current = mongo.findOne(Query.query(Criteria.where("tokenHash").is(hash)), RefreshToken.class);
    if (current == null || current.expiresAt().isBefore(Instant.now())) throw expired();
    RefreshToken claimed = mongo.findAndModify(Query.query(Criteria.where("_id").is(current.id()).and("usedAt").is(null)), new Update().set("usedAt", Instant.now()), FindAndModifyOptions.options().returnNew(true), RefreshToken.class);
    if (claimed == null) {
      RefreshToken used = mongo.findById(current.id(), RefreshToken.class);
      if (used != null && used.usedAt() != null && used.usedAt().isAfter(Instant.now().minus(REUSE_GRACE))) throw new AuthException(409, "Refreshing already", "refresh_in_progress");
      end(current.device());
      audit.record(current.user(), "refresh_token_reused", client, Map.of("device", current.device()));
      throw expired();
    }
    UserAccount user = mongo.findById(current.user(), UserAccount.class);
    boolean deviceLive = mongo.updateFirst(Query.query(Criteria.where("_id").is(oid(current.device()))), new Update().set("lastSeenAt", Instant.now()), Device.class).getMatchedCount() == 1;
    if (user == null || !deviceLive || user.blockedReason() != null) throw expired();
    return issue(user.id(), current.device(), false);
  }

  /** Ends one device's session: the device goes, with every refresh token issued to it. */
  public void end(String deviceId) {
    if (deviceId == null || !ObjectId.isValid(deviceId)) return;
    mongo.remove(Query.query(Criteria.where("_id").is(new ObjectId(deviceId))), Device.class);
    mongo.remove(Query.query(Criteria.where("device").is(new ObjectId(deviceId))), RefreshToken.class);
  }

  /** Ends every session of a member except `keep` (null: all), returning the devices signed out. */
  public List<String> endAll(String userId, String keep) {
    Criteria criteria = Criteria.where("user").is(oid(userId));
    if (keep != null && ObjectId.isValid(keep)) criteria = criteria.and("_id").ne(new ObjectId(keep));
    List<String> devices = mongo.find(Query.query(criteria), Device.class).stream().map(Device::id).toList();
    devices.forEach(this::end);
    mongo.updateFirst(Query.query(Criteria.where("_id").is(oid(userId))), new Update().set("signedOutAt", Instant.now()), UserAccount.class);
    return devices;
  }

  /** Ends the session of the token's device; an unknown or expired token is already signed out, so it's not an error. */
  public String endByRefreshToken(String refreshToken) {
    RefreshToken current = mongo.findOne(Query.query(Criteria.where("tokenHash").is(Tokens.sha256(refreshToken))), RefreshToken.class);
    if (current == null) return null;
    end(current.device());
    audit.record(current.user(), "logout", null);
    return current.device();
  }

  public List<Device> devices(String userId) {
    return mongo.find(Query.query(Criteria.where("user").is(oid(userId))).with(Sort.by(Sort.Direction.DESC, "lastSeenAt")), Device.class);
  }

  /** Signs out one of the member's own devices; another member's device is "not found". */
  public void endOwn(String userId, String deviceId) {
    if (!mongo.exists(Query.query(Criteria.where("_id").is(oid(deviceId)).and("user").is(oid(userId))), Device.class)) throw new AuthException(404, "Device not found");
    end(deviceId);
    audit.record(userId, "session_revoked", null, Map.of("device", deviceId));
  }

  public List<LoginEvent> history(String userId) {
    return mongo.find(Query.query(Criteria.where("user").is(oid(userId))).with(Sort.by(Sort.Direction.DESC, "_id")).limit(20), LoginEvent.class);
  }

  /** A fresh access token for a live device (after a password change invalidates earlier tokens). */
  public Session reissue(String userId, String sid) {
    return issue(userId, sid, false);
  }

  private Session issue(String userId, String sid, boolean newDevice) {
    Tokens.Signed access = tokens.access(userId, sid);
    String refresh = Tokens.newRefreshToken();
    Instant refreshExpires = Instant.now().plus(refreshLifetime);
    mongo.insert(new Document("tokenHash", Tokens.sha256(refresh)).append("user", new ObjectId(userId)).append("device", new ObjectId(sid)).append("expiresAt", Date.from(refreshExpires)).append("createdAt", new Date()), "refreshtokens");
    return new Session(access.token(), access.expiresAt(), refresh, refreshExpires, sid, userId, newDevice, List.of());
  }

  /** Keeps at most 20 devices per member: the least recently used go first (concurrent session limit). */
  private void trimDevices(ObjectId userId) {
    List<Device> devices = mongo.find(Query.query(Criteria.where("user").is(userId)).with(Sort.by(Sort.Direction.DESC, "lastSeenAt")), Device.class);
    devices.stream().skip(MAX_DEVICES).map(Device::id).forEach(this::end);
  }

  private static AuthException expired() {
    return new AuthException(401, "Your session has expired, please log in again", "session_expired");
  }
}
