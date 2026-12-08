/* The host provisions this executable in its independently managed egress
 * boundary. Its only IPC is an inherited per-attempt UNIX stream. */
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netdb.h>
#include <poll.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

static const char auth_host[] = "auth.openai.com";
static const char auth_service[] = "443";

static int64_t now_ms(void) {
    struct timespec value;
    clock_gettime(CLOCK_MONOTONIC, &value);
    return (int64_t)value.tv_sec * 1000 + value.tv_nsec / 1000000;
}

static bool connected_control(int fd) {
    struct sockaddr_storage peer;
    socklen_t size = sizeof peer;
    int type;
    socklen_t type_size = sizeof type;
    return !getpeername(fd, (struct sockaddr *)&peer, &size) && peer.ss_family == AF_UNIX &&
        !getsockopt(fd, SOL_SOCKET, SO_TYPE, &type, &type_size) && type == SOCK_STREAM;
}

static bool send_socket(int control, int socket_fd) {
    char tag = socket_fd < 0 ? 'X' : 'D';
    struct iovec data = {&tag, 1};
    union {
        struct cmsghdr align;
        unsigned char bytes[CMSG_SPACE(sizeof(int))];
    } ancillary;
    struct msghdr frame = {.msg_iov = &data, .msg_iovlen = 1};
    if (socket_fd >= 0) {
        memset(&ancillary, 0, sizeof ancillary);
        frame.msg_control = ancillary.bytes;
        frame.msg_controllen = sizeof ancillary.bytes;
        struct cmsghdr *entry = CMSG_FIRSTHDR(&frame);
        entry->cmsg_level = SOL_SOCKET;
        entry->cmsg_type = SCM_RIGHTS;
        entry->cmsg_len = CMSG_LEN(sizeof socket_fd);
        memcpy(CMSG_DATA(entry), &socket_fd, sizeof socket_fd);
    }
    struct pollfd writable = {control, POLLOUT, 0};
    return poll(&writable, 1, 400) == 1 && (writable.revents & POLLOUT) &&
        sendmsg(control, &frame, MSG_DONTWAIT) == 1;
}

static bool public_endpoint(const struct addrinfo *endpoint) {
    if (endpoint->ai_family == AF_INET && endpoint->ai_addrlen == sizeof(struct sockaddr_in)) {
        const struct sockaddr_in *address = (const struct sockaddr_in *)endpoint->ai_addr;
        uint32_t ip = ntohl(address->sin_addr.s_addr);
        unsigned first = ip >> 24, second = (ip >> 16) & 255;
        return ntohs(address->sin_port) == 443 && first && first != 10 && first != 127 && first < 224 &&
            !(first == 169 && second == 254) && !(first == 172 && second >= 16 && second <= 31) &&
            !(first == 192 && second == 168) && !(first == 100 && second >= 64 && second <= 127);
    }
    if (endpoint->ai_family == AF_INET6 && endpoint->ai_addrlen == sizeof(struct sockaddr_in6)) {
        const struct sockaddr_in6 *address = (const struct sockaddr_in6 *)endpoint->ai_addr;
        // Only global-unicast IPv6, with no mapped local IPv4 or link scope.
        return ntohs(address->sin6_port) == 443 && address->sin6_scope_id == 0 &&
            (address->sin6_addr.s6_addr[0] & 0xe0) == 0x20;
    }
    return false;
}

static int dial_official(int control, const char *hostname, const char *service) {
    struct addrinfo hints = {.ai_family = AF_UNSPEC, .ai_socktype = SOCK_STREAM,
        .ai_protocol = IPPROTO_TCP, .ai_flags = AI_NUMERICSERV};
    struct addrinfo *addresses = NULL;
    int64_t deadline = now_ms() + 3000;
    // Bound libc resolver calls as well as the nonblocking connect.
    alarm(3);
    int resolved = getaddrinfo(hostname, service, &hints, &addresses);
    alarm(0);
    if (resolved) return -1;
    int selected = -1;
    for (const struct addrinfo *a = addresses; a && now_ms() < deadline; a = a->ai_next) {
        if (!public_endpoint(a)) continue;
        int candidate = socket(a->ai_family, SOCK_STREAM, IPPROTO_TCP);
        if (candidate < 0) continue;
        if (fcntl(candidate, F_SETFD, FD_CLOEXEC) < 0 || fcntl(candidate, F_SETFL, O_NONBLOCK) < 0) {
            close(candidate); continue;
        }
        struct pollfd watching[] = {{control, POLLIN, 0}, {candidate, POLLOUT, 0}};
        int rc = connect(candidate, a->ai_addr, a->ai_addrlen);
        int64_t remaining = deadline - now_ms();
        if (rc && errno == EINPROGRESS && remaining > 0 &&
            poll(watching, 2, (int)remaining) > 0 && !watching[0].revents && watching[1].revents) {
            int error;
            socklen_t size = sizeof error;
            if (!getsockopt(candidate, SOL_SOCKET, SO_ERROR, &error, &size) && !error) rc = 0;
        }
        if (!rc) { selected = candidate; break; }
        close(candidate);
        if (watching[0].revents) break;
    }
    freeaddrinfo(addresses);
    return selected;
}

static int serve(int control, int (*dial)(int, const char *, const char *)) {
    if (!connected_control(control)) return 64;
    char message;
    if (recv(control, &message, 1, 0) != 1 || message != 'H' ||
        send(control, "H", 1, MSG_DONTWAIT) != 1) return 65;
    while (recv(control, &message, 1, 0) == 1) {
        if (message != 'D') return 65;
        int upstream = dial(control, auth_host, auth_service);
        bool delivered = send_socket(control, upstream);
        if (upstream >= 0) close(upstream);
        if (!delivered) return 70;
    }
    return 0;
}

int main(int argc, char **argv) {
    (void)argv;
    if (argc != 1 || signal(SIGPIPE, SIG_IGN) == SIG_ERR ||
        signal(SIGALRM, SIG_DFL) == SIG_ERR) return 64;
    return serve(3, dial_official);
}
