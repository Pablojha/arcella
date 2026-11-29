package com.arcella.auth.oauth;

/** Lets tests outside this package check GoogleService's redirect rule. */
public final class GoogleServiceAccess {
  private GoogleServiceAccess() {}

  public static String safePath(String next) {
    return GoogleService.safePath(next);
  }
}
