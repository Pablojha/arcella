package com.arcella.auth.exception;

import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * Turns failures into `{ message, code? }` with the right status. Unexpected errors are logged (their class and
 * message, never request bodies) and answered with a generic 500, so internal details never reach a member.
 */
@RestControllerAdvice
public class ApiErrors {
  private static final Logger log = LoggerFactory.getLogger(ApiErrors.class);

  @ExceptionHandler(AuthException.class)
  ResponseEntity<Map<String, Object>> known(AuthException error) {
    return reply(error.status(), error.getMessage(), error.code());
  }

  @ExceptionHandler(MethodArgumentNotValidException.class)
  ResponseEntity<Map<String, Object>> invalid(MethodArgumentNotValidException error) {
    var field = error.getBindingResult().getFieldError();
    return reply(400, field == null ? "Invalid request" : field.getDefaultMessage(), null);
  }

  @ExceptionHandler(HttpMessageNotReadableException.class)
  ResponseEntity<Map<String, Object>> unreadable(HttpMessageNotReadableException error) {
    return reply(400, "Invalid request", null);
  }

  @ExceptionHandler(Exception.class)
  ResponseEntity<Map<String, Object>> unexpected(Exception error) {
    log.error("category=unexpected error={} message={}", error.getClass().getSimpleName(), error.getMessage());
    return reply(500, "Something went wrong on our side. Please try again.", null);
  }

  private static ResponseEntity<Map<String, Object>> reply(int status, String message, String code) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("message", message);
    if (code != null) body.put("code", code);
    return ResponseEntity.status(status).body(body);
  }
}
