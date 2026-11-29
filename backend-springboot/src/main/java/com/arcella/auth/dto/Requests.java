package com.arcella.auth.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** Request bodies from Node, validated before any service runs. Messages are shown to members as they are. */
public final class Requests {
  private Requests() {}

  private static final String CODE = "\\d{6}";
  private static final String SECOND_FACTOR = "\\d{6}|[0-9a-fA-F]{4}-[0-9a-fA-F]{4}";

  public record Register(
      @NotBlank(message = "Name is required") @Size(min = 2, max = 60, message = "Name must be 2 to 60 characters") String name,
      @NotBlank(message = "Email is required") @Email(message = "Enter a valid email") @Size(max = 200) String email,
      @Pattern(regexp = "[a-zA-Z0-9_-]{3,30}", message = "A username is 3 to 30 letters, numbers, - or _") String username,
      @NotNull(message = "Password is required") @Size(max = 100) String password,
      @NotNull @Pattern(regexp = "student|alumni|faculty|professional", message = "Choose who you are") String type,
      @AssertTrue(message = "Please accept the Terms of Use and Privacy Policy") boolean acceptTerms,
      @Valid ClientInfo client) {}

  public record Login(@NotBlank(message = "Enter your email or username") @Size(max = 200) String identifier, @NotBlank(message = "Enter your password") @Size(max = 100) String password, @Valid ClientInfo client) {}

  public record VerifyEmail(@NotBlank @Email String email, @Pattern(regexp = CODE, message = "Enter the 6-digit code from your email") String code, @Valid ClientInfo client) {}

  public record EmailOnly(@NotBlank(message = "Email is required") @Email(message = "Enter a valid email") String email) {}

  public record Reset(@NotBlank @Email String email, @Pattern(regexp = CODE, message = "Enter the 6-digit code from your email") String code, @NotNull @Size(max = 100) String password, @Valid ClientInfo client) {}

  public record TwoFactorLogin(@NotBlank @Size(max = 2000) String ticket, @NotNull @Pattern(regexp = SECOND_FACTOR, message = "Enter the 6-digit code from your app, or a recovery code") String code, @Valid ClientInfo client) {}

  public record Refresh(@NotBlank @Size(max = 200) String refreshToken, @Valid ClientInfo client) {}

  public record Logout(@Size(max = 200) String refreshToken, @Size(max = 24) String sid) {}

  public record ChangePassword(@Size(max = 24) String sid, @Size(max = 100) String current, @NotNull @Size(max = 100) String password, @Valid ClientInfo client) {}

  public record ConfirmPassword(@NotNull @Size(max = 100) String password) {}

  public record Sid(@Size(max = 24) String sid) {}

  public record Code(@NotNull @Pattern(regexp = CODE, message = "Enter the 6-digit code from your app") String code) {}

  public record DisableTwoFactor(@NotNull @Size(max = 100) String password, @NotNull @Pattern(regexp = SECOND_FACTOR, message = "Enter the 6-digit code from your app, or a recovery code") String code) {}

  public record GoogleStart(@NotNull @Pattern(regexp = "login|signup|link") String intent, @Size(max = 24) String userId, boolean acceptTerms, @Size(max = 200) String next) {}

  public record GoogleCallback(@NotBlank @Size(max = 200) String state, @NotBlank @Size(max = 2000) String code, @Valid ClientInfo client) {}
}
