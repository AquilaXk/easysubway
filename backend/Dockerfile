FROM eclipse-temurin:21.0.13.1_2-jre@sha256:efbdac94c75eb3fb454923e1e312e3b4756a737bc2fc195b5d4d49f288c498b3

ARG TARGETARCH

# 베이스 이미지에 포함된 미사용 Go 바이너리(pebble)를 제거해 Go stdlib 취약점 노출을 막는다.
RUN export DEBIAN_FRONTEND=noninteractive && \
    apt-get update && \
    apt-get install -y --no-install-recommends --only-upgrade libc6 libc-bin libc-gconv-modules-extra locales login login.defs passwd && \
    rm -f /usr/bin/pebble && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --system --gid 10001 app && \
    useradd --uid 10001 --gid 10001 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin app && \
    mkdir -p /opt/easysubway/logs /opt/easysubway/native && \
    chown 10001:10001 /opt/easysubway/logs

WORKDIR /app

# bootJar만 복사한다. Gradle plain jar(*-plain.jar)는 제외한다.
COPY --chown=10001:10001 build/libs/ /tmp/jars/
COPY --chown=0:0 build/sqlite-native/${TARGETARCH}/libsqlitejdbc.so /opt/easysubway/native/libsqlitejdbc.so
COPY --chown=0:0 build/zstd-native/${TARGETARCH}/libzstd-jni-1.5.7-13.so /opt/easysubway/native/libzstd-jni-1.5.7-13.so
RUN set -eux; \
    jar="$(find /tmp/jars -maxdepth 1 -type f -name '*.jar' ! -name '*-plain.jar' | head -n 1)"; \
    test -n "$jar"; \
    mv "$jar" /app/app.jar; \
    rm -rf /tmp/jars; \
    chmod 0555 /opt/easysubway/native; \
    chmod 0444 /opt/easysubway/native/libsqlitejdbc.so /opt/easysubway/native/libzstd-jni-1.5.7-13.so

EXPOSE 8080

ENV SPRING_PROFILES_ACTIVE=prod

USER 10001:10001

ENTRYPOINT ["java", "-XX:-UseBASE64Intrinsics", "-XX:+ExitOnOutOfMemoryError", "-XX:MaxRAMPercentage=75.0", "-Dorg.sqlite.lib.path=/opt/easysubway/native", "-Dorg.sqlite.lib.name=libsqlitejdbc.so", "-DZstdNativePath=/opt/easysubway/native/libzstd-jni-1.5.7-13.so", "-jar", "/app/app.jar"]
