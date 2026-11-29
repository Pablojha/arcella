package com.arcella.auth.dto;

import jakarta.validation.constraints.Size;

/** The member's browser and address as Node saw them; shown in the device list and sign-in history. */
public record ClientInfo(@Size(max = 64) String ip, @Size(max = 300) String agent) {
  public static final ClientInfo UNKNOWN = new ClientInfo(null, null);
}
