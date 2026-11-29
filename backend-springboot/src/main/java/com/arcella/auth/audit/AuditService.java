package com.arcella.auth.audit;

import com.arcella.auth.dto.ClientInfo;
import java.util.Date;
import java.util.Map;
import org.bson.Document;
import org.bson.types.ObjectId;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.stereotype.Service;

/**
 * The security audit trail (`authevents`, kept one year): registrations, verifications, sign-outs, password changes
 * and resets, Google sign-ins and links, two-factor changes, session revocations and suspicious activity such as a
 * reused refresh token. Sign-in attempts themselves are in `loginevents`, which members see.
 *
 * Never recorded: passwords, codes, tokens, secrets or request headers. `details` holds only small, safe facts.
 * Each event is also logged with its category so it reaches Render's logs.
 */
@Service
public class AuditService {
  private static final Logger log = LoggerFactory.getLogger("audit");
  private final MongoTemplate mongo;

  public AuditService(MongoTemplate mongo) {
    this.mongo = mongo;
  }

  public void record(String userId, String event, ClientInfo client, Map<String, Object> details) {
    Document entry = new Document("event", event).append("createdAt", new Date()).append("details", details == null ? Map.of() : details);
    if (userId != null && ObjectId.isValid(userId)) entry.append("user", new ObjectId(userId));
    if (client != null) entry.append("ip", client.ip()).append("agent", client.agent());
    mongo.insert(entry, "authevents");
    log.info("category=auth_event event={} user={}", event, userId);
  }

  public void record(String userId, String event, ClientInfo client) {
    record(userId, event, client, null);
  }
}
