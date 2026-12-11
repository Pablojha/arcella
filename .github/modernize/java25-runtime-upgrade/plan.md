# Modernization Plan: Java 25 LTS Runtime Upgrade

**Project**: Arcella Auth Service (`backend-springboot`)

## Technical Framework

- **Language**: Java 21 (target: Java 25 LTS)
- **Framework**: Spring Boot 4.1.3
- **Build Tool**: Maven (Maven 3.9.9 in documented container commands)
- **Database**: MongoDB
- **Key Dependencies**: Spring Security, Spring Data MongoDB, GraalVM Native Build Tools

## Overview

Upgrade the existing Spring Boot authentication service runtime from Java 21 to
Java 25 LTS. Keep the existing Spring Boot version and service behavior intact,
and align the service's build, CI, container-based Maven commands, and
documentation with the target runtime. Validate the JVM build/test path and the
existing GraalVM 25 native-build path.

This plan is limited to `backend-springboot` and directly related build/runtime
configuration and documentation. It does not include Node services, the separate
Android project, unrelated assessment findings, deployment or infrastructure
work, a new Dockerfile, or a Maven Wrapper.

## Migration Impact Summary

| Area | Current | Target | Scope |
|---|---|---|---|
| Auth service runtime | Java 21 | Java 25 LTS | `backend-springboot` |
| Build and CI | Java 21 configuration | Java 25 configuration | Maven and service CI |
| Maven container examples | Temurin 21 image | Temurin 25 image | Service workflows and docs |
| Native executable | GraalVM 25 path exists | Validate with Java 25 | Preserve existing profile |
| Service documentation | Java 21 references | Java 25 references | Direct service guidance |

## Validation Approach

Build and run the existing Spring Boot Maven tests on Java 25. Validate the
existing GraalVM 25 native profile and its current CI integration path. Update
only service-specific runtime references; retain Java 21 settings belonging to
the separate Android project.

## Open Questions & Questionnaire

- [x] Q: Should infrastructure be provisioned? → A: No; this is a code, build,
  runtime-configuration, and documentation upgrade only.
- [x] Q: Should a separate integration-test task be added? → A: No; use the
  existing Maven and native-build verification paths without adding a new test
  scope.
- [x] Q: Should security/CVE remediation be included? → A: No; unrelated
  security findings are outside this focused plan.
- [x] Q: Should deployment or Dockerfile generation be included? → A: No;
  update existing Maven container runtime examples only.
