package com.arcella.auth.security;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Time-based one-time passwords (RFC 6238) as authenticator apps make them: SHA-1, 30-second steps, 6 digits. The
 * same algorithm and base32 secrets the Node backend stored, so existing two-factor set-ups keep working.
 */
public final class Totp {
  private static final String ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  private static final int STEP_SECONDS = 30;
  private static final SecureRandom RANDOM = new SecureRandom();

  private Totp() {}

  /** A new random secret of 160 bits, as RFC 4226 recommends, in base32. */
  public static String newSecret() {
    byte[] bytes = new byte[20];
    RANDOM.nextBytes(bytes);
    StringBuilder bits = new StringBuilder();
    for (byte value : bytes) bits.append(String.format("%8s", Integer.toBinaryString(value & 0xff)).replace(' ', '0'));
    StringBuilder out = new StringBuilder();
    for (int index = 0; index < bits.length(); index += 5) out.append(ALPHABET.charAt(Integer.parseInt(bits.substring(index, Math.min(index + 5, bits.length())), 2)));
    return out.toString();
  }

  /**
   * The time step a code belongs to (one step either side allows for clock drift), or null. Callers refuse steps at
   * or before the last one used, so a code can't be replayed.
   */
  public static Long matchStep(String secret, String code, long nowMillis) {
    long current = nowMillis / 1000 / STEP_SECONDS;
    for (long drift : new long[] {0, -1, 1}) {
      if (MessageDigest.isEqual(codeAt(secret, current + drift).getBytes(StandardCharsets.UTF_8), code.getBytes(StandardCharsets.UTF_8))) return current + drift;
    }
    return null;
  }

  public static String codeAt(String secret, long counter) {
    try {
      Mac mac = Mac.getInstance("HmacSHA1");
      mac.init(new SecretKeySpec(fromBase32(secret), "HmacSHA1"));
      byte[] hash = mac.doFinal(java.nio.ByteBuffer.allocate(8).putLong(counter).array());
      int offset = hash[hash.length - 1] & 0xf;
      int binary = ((hash[offset] & 0x7f) << 24) | ((hash[offset + 1] & 0xff) << 16) | ((hash[offset + 2] & 0xff) << 8) | (hash[offset + 3] & 0xff);
      return String.format("%06d", binary % 1_000_000);
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }

  /** The link authenticator apps open (and QR codes carry) to add the account. */
  public static String otpauthUrl(String secret, String account) {
    String label = URLEncoder.encode("Arcella:" + account, StandardCharsets.UTF_8).replace("+", "%20");
    return "otpauth://totp/" + label + "?secret=" + secret + "&issuer=Arcella&algorithm=SHA1&digits=6&period=" + STEP_SECONDS;
  }

  private static byte[] fromBase32(String text) {
    StringBuilder bits = new StringBuilder();
    for (char ch : text.replaceAll("=+$", "").toUpperCase().toCharArray()) bits.append(String.format("%5s", Integer.toBinaryString(ALPHABET.indexOf(ch))).replace(' ', '0'));
    byte[] out = new byte[bits.length() / 8];
    for (int index = 0; index < out.length; index++) out[index] = (byte) Integer.parseInt(bits.substring(index * 8, index * 8 + 8), 2);
    return out;
  }
}
