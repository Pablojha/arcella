package com.arcella.auth.security;

import com.arcella.auth.config.AuthProperties;
import com.arcella.auth.exception.AuthException;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.bouncycastle.crypto.generators.Argon2BytesGenerator;
import org.bouncycastle.crypto.params.Argon2Parameters;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.crypto.bcrypt.BCrypt;
import org.springframework.stereotype.Component;

/**
 * Password hashing and the password policy.
 *
 * Hashes are Argon2id with OWASP's baseline (19 MiB, 2 passes, 1 lane), in the standard PHC string form, so they are
 * interchangeable with the hashes the Node backend stored (its `argon2` library writes the parameters in a different
 * order, which this parser accepts). Accounts from before Argon2id still hold bcrypt hashes; they are verified and
 * then upgraded at the next successful sign-in, so nobody has to reset.
 */
@Component
public class Passwords {
  private static final Logger log = LoggerFactory.getLogger(Passwords.class);
  private static final int MEMORY_KB = 19_456;
  private static final int ITERATIONS = 2;
  private static final int PARALLELISM = 1;
  private static final int MIN_LENGTH = 10;
  private static final int MAX_LENGTH = 100;
  private static final Base64.Encoder B64 = Base64.getEncoder().withoutPadding();
  private static final SecureRandom RANDOM = new SecureRandom();

  private final Set<String> common;
  private final boolean pwnedCheck;
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();

  public Passwords(AuthProperties properties) {
    this.pwnedCheck = properties.pwnedCheck();
    try (var reader = new BufferedReader(new InputStreamReader(getClass().getResourceAsStream("/common-passwords.txt"), StandardCharsets.UTF_8))) {
      this.common = reader.lines().map(String::trim).filter(line -> !line.isEmpty()).map(line -> line.toLowerCase(Locale.ROOT)).collect(Collectors.toUnmodifiableSet());
    } catch (Exception error) {
      throw new IllegalStateException("common-passwords.txt is missing", error);
    }
  }

  public String hash(String password) {
    byte[] salt = new byte[16];
    RANDOM.nextBytes(salt);
    byte[] hash = argon2(password, salt, MEMORY_KB, ITERATIONS, PARALLELISM, 32);
    return "$argon2id$v=19$m=" + MEMORY_KB + ",t=" + ITERATIONS + ",p=" + PARALLELISM + "$" + B64.encodeToString(salt) + "$" + B64.encodeToString(hash);
  }

  /** Checks a password against a stored Argon2id or bcrypt hash in constant time. Anything unrecognised fails. */
  public boolean matches(String password, String stored) {
    if (password == null || stored == null) return false;
    if (stored.startsWith("$2")) return BCrypt.checkpw(password, stored);
    String[] parts = stored.split("\\$");
    if (parts.length != 6 || !"argon2id".equals(parts[1])) return false;
    Map<String, Integer> params = new HashMap<>();
    for (String pair : parts[3].split(",")) {
      String[] keyValue = pair.split("=");
      params.put(keyValue[0], Integer.parseInt(keyValue[1]));
    }
    byte[] salt = Base64.getDecoder().decode(parts[4]);
    byte[] expected = Base64.getDecoder().decode(parts[5]);
    byte[] actual = argon2(password, salt, params.get("m"), params.get("t"), params.get("p"), expected.length);
    return MessageDigest.isEqual(expected, actual);
  }

  /** Whether a stored hash is bcrypt or uses weaker settings than today's, so it should be replaced after sign-in. */
  public boolean needsUpgrade(String stored) {
    return stored.startsWith("$2") || !stored.contains("m=" + MEMORY_KB) || !stored.contains("t=" + ITERATIONS);
  }

  /**
   * Refuses weak new passwords: shorter than 10 characters, on the common-passwords list, containing the member's
   * name or email name, or (when enabled) found in a known data breach. Only the first 5 characters of the password's
   * SHA-1 leave the server for that check (k-anonymity), and it is skipped if the service can't be reached.
   */
  public void assertStrong(String password, String email, String name) {
    if (password == null || password.length() < MIN_LENGTH) throw new AuthException(400, "Use at least " + MIN_LENGTH + " characters for your password");
    if (password.length() > MAX_LENGTH) throw new AuthException(400, "Use at most " + MAX_LENGTH + " characters for your password");
    String lower = password.toLowerCase(Locale.ROOT);
    if (common.contains(lower)) throw new AuthException(400, "That password is too common. Try a short phrase only you would know.");
    String emailName = email == null ? "" : email.split("@")[0].toLowerCase(Locale.ROOT);
    if (emailName.length() >= 4 && lower.contains(emailName)) throw new AuthException(400, "Your password shouldn't contain your email address");
    for (String word : name == null ? new String[0] : name.toLowerCase(Locale.ROOT).split("\\s+")) {
      if (word.length() >= 4 && lower.contains(word)) throw new AuthException(400, "Your password shouldn't contain your name");
    }
    if (pwnedCheck && breached(password)) throw new AuthException(400, "That password has appeared in a data breach. Please choose a different one.");
  }

  private boolean breached(String password) {
    try {
      String sha1 = HexFormat.of().withUpperCase().formatHex(MessageDigest.getInstance("SHA-1").digest(password.getBytes(StandardCharsets.UTF_8)));
      HttpRequest request = HttpRequest.newBuilder(URI.create("https://api.pwnedpasswords.com/range/" + sha1.substring(0, 5))).header("Add-Padding", "true").timeout(Duration.ofSeconds(3)).build();
      String body = http.send(request, HttpResponse.BodyHandlers.ofString()).body();
      String suffix = sha1.substring(5);
      return body.lines().anyMatch(line -> line.startsWith(suffix + ":") && !line.endsWith(":0"));
    } catch (Exception error) {
      log.warn("category=password_check message=breach check unavailable, skipped");
      return false;
    }
  }

  private static byte[] argon2(String password, byte[] salt, int memoryKb, int iterations, int parallelism, int length) {
    Argon2Parameters parameters = new Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
        .withVersion(Argon2Parameters.ARGON2_VERSION_13)
        .withMemoryAsKB(memoryKb)
        .withIterations(iterations)
        .withParallelism(parallelism)
        .withSalt(salt)
        .build();
    Argon2BytesGenerator generator = new Argon2BytesGenerator();
    generator.init(parameters);
    byte[] out = new byte[length];
    generator.generateBytes(password.getBytes(StandardCharsets.UTF_8), out);
    return out;
  }
}
