package com.arcella.auth.config;

import java.time.Duration;
import java.util.Date;
import java.util.List;
import java.util.function.Consumer;
import org.bson.Document;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.index.Index;
import org.springframework.data.mongodb.core.index.PartialIndexFilter;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.stereotype.Component;

/**
 * Versioned database migrations, run once each at start-up and recorded in `authmigrations` (the role Flyway plays
 * for SQL databases, which it doesn't support for MongoDB). Every migration is additive (new indexes and collections),
 * never drops or rewrites data, and is safe if another instance runs it at the same time.
 *
 * Rolling back: docs/DATABASE_SCHEMA.md lists the one command that undoes each migration.
 */
@Component
public class Migrations implements ApplicationRunner {
  private static final Logger log = LoggerFactory.getLogger(Migrations.class);

  private record Migration(String id, Consumer<MongoTemplate> apply) {}

  private static final List<Migration> ALL = List.of(
      new Migration("001-auth-indexes", mongo -> {
        mongo.indexOps("refreshtokens").ensureIndex(new Index("tokenHash", Sort.Direction.ASC).unique());
        mongo.indexOps("refreshtokens").ensureIndex(new Index("device", Sort.Direction.ASC));
        mongo.indexOps("refreshtokens").ensureIndex(new Index("expiresAt", Sort.Direction.ASC).expire(Duration.ZERO));
        mongo.indexOps("oauthstates").ensureIndex(new Index("stateHash", Sort.Direction.ASC).unique());
        mongo.indexOps("oauthstates").ensureIndex(new Index("createdAt", Sort.Direction.ASC).expire(Duration.ofMinutes(10)));
        mongo.indexOps("authevents").ensureIndex(new Index().on("user", Sort.Direction.ASC).on("_id", Sort.Direction.DESC));
        mongo.indexOps("authevents").ensureIndex(new Index("createdAt", Sort.Direction.ASC).expire(Duration.ofDays(365)));
        // One Arcella account per Google account; most members have none, so only strings are indexed.
        mongo.indexOps("users").ensureIndex(new Index("googleId", Sort.Direction.ASC).unique().partial(PartialIndexFilter.of(Criteria.where("googleId").type(2))));
      }));

  private final MongoTemplate mongo;

  public Migrations(MongoTemplate mongo) {
    this.mongo = mongo;
  }

  @Override
  public void run(ApplicationArguments args) {
    for (Migration migration : ALL) {
      if (mongo.getCollection("authmigrations").countDocuments(new Document("_id", migration.id())) > 0) continue;
      migration.apply().accept(mongo);
      mongo.getCollection("authmigrations").insertOne(new Document("_id", migration.id()).append("appliedAt", new Date()));
      log.info("category=migration applied={}", migration.id());
    }
  }
}
