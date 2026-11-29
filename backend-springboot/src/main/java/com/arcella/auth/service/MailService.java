package com.arcella.auth.service;

import com.arcella.auth.config.AuthProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

/**
 * Sends sign-up codes, reset codes and security notices by SMTP. Without MAIL_HOST it reports "not sent", and callers
 * decide what that means (in development the code is shown instead; in production the member is told email isn't
 * set up). Failures are logged without the recipient's address or the message.
 */
@Service
public class MailService {
  private static final Logger log = LoggerFactory.getLogger(MailService.class);
  private final ObjectProvider<JavaMailSender> sender;
  private final String from;
  private final boolean configured;

  public MailService(ObjectProvider<JavaMailSender> sender, AuthProperties properties, @Value("${spring.mail.host:}") String host) {
    this.sender = sender;
    this.from = properties.mailFrom();
    this.configured = host != null && !host.isBlank();
  }

  public boolean configured() {
    return configured;
  }

  public boolean send(String to, String subject, String text) {
    if (!configured) return false;
    try {
      SimpleMailMessage message = new SimpleMailMessage();
      message.setFrom(from);
      message.setTo(to);
      message.setSubject(subject);
      message.setText(text);
      sender.getObject().send(message);
      return true;
    } catch (Exception error) {
      log.error("category=mail message=could not send error={}", error.getClass().getSimpleName());
      return false;
    }
  }
}
