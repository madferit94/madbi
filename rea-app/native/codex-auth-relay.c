/* Single-use local CONNECT relay. Launched by the native owner under a
 * separate Seatbelt with no outbound sockets and no user file access. */
#include <arpa/inet.h>
#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

#define AUTH_HOST "auth.openai.com"
#define HEADER_CAP 4096
#define TLS_CAP 16389
#define CONTROL 0
#define ABORT (-2)

static int64_t ms(void) {
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
}

static int ready(int fd, short events, int64_t deadline) {
    struct pollfd f[] = {{CONTROL, POLLIN, 0}, {fd, events, 0}};
    int64_t delay = deadline - ms();
    if (delay <= 0 || poll(f, 2, (int)delay) <= 0) return -1;
    if (f[0].revents) return ABORT;
    return f[1].revents & events ? 0 : -1;
}

static bool write_all(int fd, const void *data, size_t size, int64_t deadline) {
    const uint8_t *p = data;
    while (size) {
        if (ready(fd, POLLOUT, deadline)) return false;
        ssize_t n = send(fd, p, size, 0);
        if (n <= 0) return false;
        p += n;
        size -= (size_t)n;
    }
    return true;
}

static bool read_all(int fd, uint8_t *dst, size_t size, int64_t deadline) {
    while (size) {
        if (ready(fd, POLLIN, deadline)) return false;
        ssize_t n = recv(fd, dst, size, 0);
        if (n <= 0) return false;
        dst += n;
        size -= (size_t)n;
    }
    return true;
}

static bool header_ok(char *buffer, const char *credential) {
    const char *request = "CONNECT " AUTH_HOST ":443 HTTP/1.1\r\n";
    if (strncmp(buffer, request, strlen(request)) != 0) return false;
    bool authenticated = false, matched_host = false;
    for (char *line = buffer + strlen(request); strcmp(line, "\r\n");) {
        char *end = strstr(line, "\r\n");
        if (!end || end == line) return false;
        *end = 0;
        const char *auth = "Proxy-Authorization: ";
        const char *host = "Host: ";
        if (!strncasecmp(line, auth, strlen(auth))) {
            if (authenticated || strlen(line + strlen(auth)) != strlen(credential) ||
                timingsafe_bcmp(line + strlen(auth), credential, strlen(credential))) return false;
            authenticated = true;
        } else if (!strncasecmp(line, host, strlen(host))) {
            if (matched_host || strcmp(line + strlen(host), AUTH_HOST ":443")) return false;
            matched_host = true;
        } else if (strncasecmp(line, "Proxy-Connection: ", 18) &&
                   strncasecmp(line, "User-Agent: ", 12)) {
            return false;
        }
        line = end + 2;
    }
    return authenticated && matched_host;
}

static size_t word(const uint8_t *p) { return (size_t)p[0] * 256 + p[1]; }

static bool tls_auth_name(const uint8_t *p, size_t n) {
    if (n < 39 || p[0] != 1 || ((size_t)p[1] << 16 | word(p + 2)) != n - 4) return false;
    size_t i = 38;
    size_t id_len = p[i++];
    if (id_len > n - i || n - i - id_len < 2) return false;
    i += id_len;
    size_t suites = word(p + i);
    i += 2;
    if (suites > n - i || n - i - suites < 1) return false;
    i += suites;
    size_t compression = p[i++];
    if (compression > n - i || n - i - compression < 2) return false;
    i += compression;
    size_t extensions = word(p + i);
    i += 2;
    if (extensions != n - i) return false;
    bool found = false;
    while (n - i >= 4) {
        size_t type = word(p + i), length = word(p + i + 2);
        i += 4;
        if (length > n - i || type == 0xfe0d) return false;
        if (type == 0) {
            size_t auth_size = strlen(AUTH_HOST);
            if (found || length != auth_size + 5 || word(p + i) != length - 2 ||
                p[i + 2] != 0 || word(p + i + 3) != auth_size ||
                memcmp(p + i + 5, AUTH_HOST, auth_size)) return false;
            found = true;
        }
        i += length;
    }
    return found && i == n;
}

static int nonblocking(int fd) {
    if (fd < 0) return -1;
    if (fcntl(fd, F_SETFL, O_NONBLOCK) == -1) { close(fd); return -1; }
    return fd;
}

static bool stream_family(int fd, sa_family_t family) {
    int type;
    socklen_t type_size = sizeof type;
    struct sockaddr_storage peer;
    socklen_t peer_size = sizeof peer;
    return !getsockopt(fd, SOL_SOCKET, SO_TYPE, &type, &type_size) && type == SOCK_STREAM &&
        !getpeername(fd, (struct sockaddr *)&peer, &peer_size) && peer.ss_family == family;
}

static int lose_gateway(int *gateway) {
    close(*gateway);
    *gateway = -1;
    return -1;
}

static int gateway_connection(int *gateway, int64_t deadline) {
    if (!write_all(*gateway, "D", 1, deadline) || ready(*gateway, POLLIN, deadline))
        return lose_gateway(gateway);
    char tag = 0;
    struct iovec piece = {&tag, 1};
    union {
        struct cmsghdr alignment;
        unsigned char bytes[CMSG_SPACE(sizeof(int) * 4)];
    } control;
    struct msghdr message = {.msg_iov = &piece, .msg_iovlen = 1,
        .msg_control = control.bytes, .msg_controllen = sizeof(control.bytes)};
    ssize_t received = recvmsg(*gateway, &message, 0);
    if (received != 1) return lose_gateway(gateway);
    if (tag == 'X' && !(message.msg_flags & (MSG_CTRUNC | MSG_TRUNC)) &&
        !CMSG_FIRSTHDR(&message)) return -1;
    bool valid = tag == 'D' && !(message.msg_flags & (MSG_CTRUNC | MSG_TRUNC));
    int upstream = -1;
    for (struct cmsghdr *cmsg = CMSG_FIRSTHDR(&message); cmsg; cmsg = CMSG_NXTHDR(&message, cmsg)) {
        if (cmsg->cmsg_level != SOL_SOCKET || cmsg->cmsg_type != SCM_RIGHTS ||
            cmsg->cmsg_len < CMSG_LEN(sizeof(int))) {
            valid = false;
            continue;
        }
        size_t size = cmsg->cmsg_len - CMSG_LEN(0);
        unsigned char *bytes = CMSG_DATA(cmsg);
        for (size_t i = 0; size - i >= sizeof(int); i += sizeof(int)) {
            int fd;
            memcpy(&fd, bytes + i, sizeof fd);
            if (upstream < 0) upstream = fd;
            else { close(fd); valid = false; }
        }
        if (size != sizeof(int)) valid = false;
    }
    if (upstream < 0) return lose_gateway(gateway);
    struct sockaddr_storage peer;
    socklen_t size = sizeof peer;
    if (!valid || (!stream_family(upstream, AF_INET) && !stream_family(upstream, AF_INET6)) ||
        getpeername(upstream, (struct sockaddr *)&peer, &size)) {
        close(upstream);
        return lose_gateway(gateway);
    }
    unsigned port = peer.ss_family == AF_INET ?
        ntohs(((const struct sockaddr_in *)&peer)->sin_port) :
        ntohs(((const struct sockaddr_in6 *)&peer)->sin6_port);
#ifndef MADBI_RELAY_FIXTURE
    if (port != 443) { close(upstream); return lose_gateway(gateway); }
#else
    if (port < 1024) { close(upstream); return lose_gateway(gateway); }
#endif
    if (fcntl(upstream, F_SETFD, FD_CLOEXEC) < 0) { close(upstream); return -1; }
    return nonblocking(upstream);
}

static void tunnel(int client, bool enabled, const char *credential, int *gateway) {
    static const char deny[] = "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n";
    static const char accepted[] = "HTTP/1.1 200 Connection Established\r\n\r\n";
    int64_t deadline = ms() + 4000;
    char header[HEADER_CAP];
    if (!enabled) { write_all(client, deny, sizeof deny - 1, deadline); return; }
    size_t i = 0;
    while (i < sizeof header - 1) {
        if (!read_all(client, (uint8_t *)header + i, 1, deadline) || !header[i]) return;
        i++;
        if (i >= 4 && !memcmp(header + i - 4, "\r\n\r\n", 4)) break;
    }
    if (i < 4 || memcmp(header + i - 4, "\r\n\r\n", 4)) return;
    header[i] = 0;
    if (!header_ok(header, credential)) { write_all(client, deny, sizeof deny - 1, deadline); return; }
    if (!write_all(client, accepted, sizeof accepted - 1, deadline)) return;
    uint8_t frame[TLS_CAP];
    if (!read_all(client, frame, 5, deadline) || frame[0] != 22 || frame[1] != 3) return;
    size_t length = word(frame + 3);
    if (length > sizeof frame - 5 || !read_all(client, frame + 5, length, deadline) ||
        !tls_auth_name(frame + 5, length)) return;

    int upstream = gateway_connection(gateway, deadline);
    if (upstream < 0) return;
    if (!write_all(upstream, frame, length + 5, deadline)) goto done;
    for (;;) {
        struct pollfd f[] = {{CONTROL, POLLIN, 0}, {client, POLLIN, 0}, {upstream, POLLIN, 0}};
        if (poll(f, 3, 30000) <= 0 || f[0].revents) break;
        for (i = 1; i < 3; i++) {
            if (!f[i].revents) continue;
            ssize_t n = recv(f[i].fd, frame, sizeof frame, 0);
            if (n <= 0 || !write_all(f[3 - i].fd, frame, (size_t)n, ms() + 4000)) goto done;
        }
    }
done:
    close(upstream);
}

static bool credential_ok(const char *s) {
    if (strncmp(s, "Basic ", 6) || strlen(s) != 98) return false;
    for (size_t i = 6; s[i]; i++) {
        unsigned char c = (unsigned char)s[i];
        if (!isalnum(c) && c != '+' && c != '/' && c != '=') return false;
    }
    return true;
}

int main(int argc, char **argv) {
    if (argc != 2) return 64;
    char *end = NULL;
    long fd = strtol(argv[1], &end, 10);
    if (*end || fd < 3 || fd > 1024 || !stream_family((int)fd, AF_UNIX)) return 64;
    int gateway = nonblocking((int)fd);
    if (gateway < 0) return 64;
    if (signal(SIGPIPE, SIG_IGN) == SIG_ERR) return 70;
    setvbuf(stdin, NULL, _IONBF, 0);
    char credential[128];
    if (!fgets(credential, sizeof credential, stdin)) return 64;
    char *line_end = strchr(credential, '\n');
    if (!line_end) return 64;
    *line_end = 0;
    if (!credential_ok(credential)) return 64;
    int64_t startup_deadline = ms() + 1200;
    uint8_t ack;
    if (!write_all(gateway, "H", 1, startup_deadline) ||
        !read_all(gateway, &ack, 1, startup_deadline) || ack != 'H') return 69;
    int listener = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in local = {.sin_family = AF_INET, .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    socklen_t len = sizeof local;
    if (listener < 0 || bind(listener, (struct sockaddr *)&local, sizeof local) ||
        listen(listener, 4) || getsockname(listener, (struct sockaddr *)&local, &len)) return 70;
    printf("PORT %u\n", ntohs(local.sin_port));
    fflush(stdout);
    bool enabled = false;
    while (gateway >= 0) {
        struct pollfd f[] = {{CONTROL, POLLIN, 0}, {listener, POLLIN, 0}, {gateway, POLLIN, 0}};
        if (poll(f, 3, -1) <= 0 || f[2].revents) break;
        if (f[0].revents) {
            char cmd[16];
            if (!fgets(cmd, sizeof cmd, stdin) || !strcmp(cmd, "close\n")) break;
            if (!strcmp(cmd, "enable\n")) enabled = true;
            else if (!strcmp(cmd, "disable\n")) enabled = false;
            else break;
            printf("%s\n", enabled ? "OPEN" : "SEALED");
            fflush(stdout);
        }
        if (f[1].revents & POLLIN) {
            int client = nonblocking(accept(listener, NULL, NULL));
            if (client >= 0) { tunnel(client, enabled, credential, &gateway); close(client); }
        }
    }
    close(listener);
    if (gateway >= 0) close(gateway);
    return 0;
}
