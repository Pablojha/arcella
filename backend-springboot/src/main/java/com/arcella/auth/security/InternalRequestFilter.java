package com.arcella.auth.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Accepts a request to /internal only if the Node backend signed it.
 *
 * Node sends `X-Arcella-Timestamp` (milliseconds) and `X-Arcella-Signature`, the hex HMAC-SHA256 under the shared
 * INTERNAL_AUTH_SECRET of: timestamp, method, path with query, and the SHA-256 of the body, joined by newlines.
 * Requests older than 60 seconds are refused, so a captured request can't be replayed later, and the body can't be
 * changed without breaking the signature. With no secret configured, every request is refused (fail closed).
 */
public class InternalRequestFilter extends OncePerRequestFilter {
  public static final String ROLE = "NODE_BACKEND";
  private static final long MAX_SKEW_MS = 60_000;
  private static final int MAX_BODY = 64 * 1024;

  private final byte[] secret;

  public InternalRequestFilter(String secret) {
    this.secret = secret == null ? new byte[0] : secret.getBytes(StandardCharsets.UTF_8);
  }

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    return !request.getRequestURI().startsWith("/internal/");
  }

  @Override
  protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
    byte[] body = request.getInputStream().readNBytes(MAX_BODY + 1);
    if (body.length > MAX_BODY) {
      response.sendError(413);
      return;
    }
    CachedBody wrapped = new CachedBody(request, body);
    if (signedByNode(wrapped, body)) {
      var node = new UsernamePasswordAuthenticationToken("node-backend", null, List.of(new SimpleGrantedAuthority("ROLE_" + ROLE)));
      SecurityContextHolder.getContext().setAuthentication(node);
    }
    chain.doFilter(wrapped, response);
  }

  private boolean signedByNode(HttpServletRequest request, byte[] body) {
    String timestamp = request.getHeader("X-Arcella-Timestamp");
    String signature = request.getHeader("X-Arcella-Signature");
    if (secret.length < 32 || timestamp == null || signature == null) return false;
    try {
      if (Math.abs(System.currentTimeMillis() - Long.parseLong(timestamp)) > MAX_SKEW_MS) return false;
      String path = request.getRequestURI() + (request.getQueryString() == null ? "" : "?" + request.getQueryString());
      String expected = sign(secret, timestamp + "\n" + request.getMethod() + "\n" + path + "\n" + sha256(body));
      return MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8), signature.getBytes(StandardCharsets.UTF_8));
    } catch (NumberFormatException error) {
      return false;
    }
  }

  /** The signature Node computes; also used by the tests. */
  public static String sign(byte[] secret, String payload) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(secret, "HmacSHA256"));
      return HexFormat.of().formatHex(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }

  public static String sha256(byte[] data) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }

  /** The request with its body read once, so it can be both checked here and parsed by the controller. */
  private static final class CachedBody extends HttpServletRequestWrapper {
    private final byte[] body;

    CachedBody(HttpServletRequest request, byte[] body) {
      super(request);
      this.body = body;
    }

    @Override
    public ServletInputStream getInputStream() {
      ByteArrayInputStream input = new ByteArrayInputStream(body);
      return new ServletInputStream() {
        public int read() {
          return input.read();
        }

        public boolean isFinished() {
          return input.available() == 0;
        }

        public boolean isReady() {
          return true;
        }

        public void setReadListener(ReadListener listener) {
          throw new UnsupportedOperationException();
        }
      };
    }

    @Override
    public BufferedReader getReader() {
      return new BufferedReader(new InputStreamReader(getInputStream(), StandardCharsets.UTF_8));
    }
  }
}
