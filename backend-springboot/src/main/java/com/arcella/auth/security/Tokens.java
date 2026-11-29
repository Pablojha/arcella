package com.arcella.auth.security;

import com.arcella.auth.config.AuthProperties;
import com.arcella.auth.exception.AuthException;
import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.interfaces.RSAPrivateCrtKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.RSAPublicKeySpec;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Signs short-lived access tokens and the two-factor step's ticket, and makes refresh tokens.
 *
 * Access tokens are RS256 JWTs (10 minutes by default) carrying only the member id (`sub`) and the device (`sid`),
 * for the audience `arcella-api`. Node checks them with this service's public key, so no call is needed per request;
 * roles are not in the token, because Node reads them fresh from the database on every request.
 *
 * Refresh tokens are 256-bit random strings. Only their SHA-256 hash is stored; the raw value lives in an HttpOnly
 * cookie set by Node and is never logged.
 */
@Component
public class Tokens {
  private static final Logger log = LoggerFactory.getLogger(Tokens.class);
  private static final SecureRandom RANDOM = new SecureRandom();
  private static final String TICKET_AUDIENCE = "arcella-auth:two-factor";

  private final RSAKey key;
  private final AuthProperties.Jwt settings;

  public Tokens(AuthProperties properties) throws Exception {
    this.settings = properties.jwt();
    String pem = settings.privateKey();
    if (pem == null || pem.isBlank()) {
      // Development only: production refuses to start without a key (StartupChecks).
      log.warn("category=startup message=JWT_PRIVATE_KEY not set, using a temporary key; sessions end when the service restarts");
      this.key = new RSAKeyGenerator(2048).keyIDFromThumbprint(true).generate();
    } else {
      this.key = fromPem(pem);
    }
  }

  public record Signed(String token, Instant expiresAt) {}

  public Signed access(String userId, String deviceId) {
    Instant expires = Instant.now().plusSeconds(settings.accessMinutes() * 60L);
    return new Signed(sign(new JWTClaimsSet.Builder().issuer(settings.issuer()).audience(settings.audience()).subject(userId).claim("sid", deviceId), expires), expires);
  }

  /** Proof that the password was right, good for 5 minutes and only for the two-factor step (another audience). */
  public String ticket(String userId) {
    return sign(new JWTClaimsSet.Builder().issuer(settings.issuer()).audience(TICKET_AUDIENCE).subject(userId), Instant.now().plusSeconds(300));
  }

  /** The member id in a valid, unexpired two-factor ticket, or a 401. */
  public String ticketUser(String ticket) {
    try {
      SignedJWT jwt = SignedJWT.parse(ticket);
      JWTClaimsSet claims = jwt.getJWTClaimsSet();
      boolean valid = JWSAlgorithm.RS256.equals(jwt.getHeader().getAlgorithm())
          && jwt.verify(new RSASSAVerifier(key.toRSAPublicKey()))
          && settings.issuer().equals(claims.getIssuer())
          && claims.getAudience().equals(List.of(TICKET_AUDIENCE))
          && claims.getExpirationTime().after(new Date());
      if (valid) return claims.getSubject();
    } catch (Exception error) {
      // Malformed or forged: answered below.
    }
    throw new AuthException(401, "This sign-in took too long. Please enter your password again.");
  }

  /** The public key set Node uses to check access tokens (no private parts). */
  public Map<String, Object> publicKeys() {
    return new JWKSet(key.toPublicJWK()).toJSONObject();
  }

  public static String newRefreshToken() {
    byte[] bytes = new byte[32];
    RANDOM.nextBytes(bytes);
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
  }

  public static String randomToken(int bytes) {
    byte[] value = new byte[bytes];
    RANDOM.nextBytes(value);
    return Base64.getUrlEncoder().withoutPadding().encodeToString(value);
  }

  public static String sha256(String value) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }

  private String sign(JWTClaimsSet.Builder claims, Instant expires) {
    try {
      Instant now = Instant.now();
      JWTClaimsSet set = claims.issueTime(Date.from(now)).expirationTime(Date.from(expires)).jwtID(UUID.randomUUID().toString()).build();
      SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(key.getKeyID()).type(JOSEObjectType.JWT).build(), set);
      jwt.sign(new RSASSASigner(key));
      return jwt.serialize();
    } catch (Exception error) {
      throw new IllegalStateException("Could not sign a token", error);
    }
  }

  /** Reads a PKCS#8 PEM RSA private key (as made by `openssl genpkey`) and derives its public half. */
  static RSAKey fromPem(String pem) throws Exception {
    String base64 = pem.replace("\\n", "\n").replaceAll("-----[A-Z ]+-----", "").replaceAll("\\s", "");
    KeyFactory factory = KeyFactory.getInstance("RSA");
    RSAPrivateCrtKey privateKey = (RSAPrivateCrtKey) factory.generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(base64)));
    RSAPublicKey publicKey = (RSAPublicKey) factory.generatePublic(new RSAPublicKeySpec(privateKey.getModulus(), privateKey.getPublicExponent()));
    RSAKey jwk = new RSAKey.Builder(publicKey).privateKey(privateKey).build();
    return new RSAKey.Builder(jwk).keyID(jwk.computeThumbprint().toString()).build();
  }
}
