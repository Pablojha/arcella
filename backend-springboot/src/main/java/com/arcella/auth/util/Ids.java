package com.arcella.auth.util;

import com.arcella.auth.exception.AuthException;
import org.bson.types.ObjectId;

/** Ids arrive as strings from Node; a malformed one is simply "not found", never a server error. */
public final class Ids {
  private Ids() {}

  public static ObjectId oid(String id) {
    if (id == null || !ObjectId.isValid(id)) throw new AuthException(404, "Not found");
    return new ObjectId(id);
  }
}
