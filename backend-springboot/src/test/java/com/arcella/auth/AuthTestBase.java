package com.arcella.auth;

import com.arcella.auth.security.InternalRequestFilter;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.test.context.ActiveProfiles;

/**
 * Starts the service on a random port against the test database (emptied before each test) and calls it the way the
 * Node backend does: JSON bodies signed with the shared secret.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles({"dev", "test"})
public abstract class AuthTestBase {
  protected static final String SECRET = "test-only-internal-secret-0123456789abcdef";
  protected static final String PASSWORD = "Drafting-Table-42";
  protected static final Map<String, String> CLIENT = Map.of("ip", "203.0.113.7", "agent", "JUnit browser");

  @Value("${local.server.port}")
  int port;

  @Autowired
  protected MongoTemplate mongo;

  protected final JsonMapper json = JsonMapper.builder().build();
  private final HttpClient http = HttpClient.newHttpClient();

  public record Reply(int status, JsonNode body) {}

  @BeforeEach
  void emptyDatabase() {
    for (String name : mongo.getCollectionNames()) if (!name.equals("authmigrations")) mongo.getCollection(name).deleteMany(new org.bson.Document());
  }

  protected Reply call(String method, String path, Object body) throws Exception {
    return send(method, path, body, System.currentTimeMillis(), SECRET);
  }

  protected Reply send(String method, String path, Object body, long timestamp, String secret) throws Exception {
    byte[] bytes = body == null ? new byte[0] : json.writeValueAsBytes(body);
    String signature = InternalRequestFilter.sign(secret.getBytes(StandardCharsets.UTF_8), timestamp + "\n" + method + "\n" + path + "\n" + InternalRequestFilter.sha256(bytes));
    HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
        .header("Content-Type", "application/json")
        .header("X-Arcella-Timestamp", String.valueOf(timestamp))
        .header("X-Arcella-Signature", signature)
        .method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofByteArray(bytes))
        .build();
    return reply(http.send(request, HttpResponse.BodyHandlers.ofString()));
  }

  /** Signs `signedFor` but sends `sent`, as an attacker who changed a captured request would. */
  protected Reply raw(String method, String path, byte[] signedFor, byte[] sent) throws Exception {
    long timestamp = System.currentTimeMillis();
    String signature = InternalRequestFilter.sign(SECRET.getBytes(StandardCharsets.UTF_8), timestamp + "\n" + method + "\n" + path + "\n" + InternalRequestFilter.sha256(signedFor));
    HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).header("Content-Type", "application/json")
        .header("X-Arcella-Timestamp", String.valueOf(timestamp)).header("X-Arcella-Signature", signature).method(method, HttpRequest.BodyPublishers.ofByteArray(sent)).build();
    return reply(http.send(request, HttpResponse.BodyHandlers.ofString()));
  }

  protected Reply unsigned(String method, String path) throws Exception {
    return reply(http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).method(method, HttpRequest.BodyPublishers.noBody()).build(), HttpResponse.BodyHandlers.ofString()));
  }

  private Reply reply(HttpResponse<String> response) throws Exception {
    return new Reply(response.statusCode(), response.body().isEmpty() ? json.createObjectNode() : json.readTree(response.body()));
  }

  /** Registers and verifies a member, returning their first session. */
  protected JsonNode member(String email) throws Exception {
    Reply registered = call("POST", "/internal/auth/register", Map.of("name", "Test Member", "email", email, "password", PASSWORD, "type", "student", "acceptTerms", true, "client", CLIENT));
    Reply verified = call("POST", "/internal/auth/verify-email", Map.of("email", email, "code", registered.body().get("devCode").asString(), "client", CLIENT));
    return verified.body().get("session");
  }
}
