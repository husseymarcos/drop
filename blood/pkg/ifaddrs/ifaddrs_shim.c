#include <ifaddrs.h>
#include <netinet/in.h>
#include <stddef.h>
#include <string.h>

int drop_ifaddrs_open(struct ifaddrs **out) {
    return getifaddrs(out);
}

void drop_ifaddrs_close(struct ifaddrs *head) {
    freeifaddrs(head);
}

struct ifaddrs *drop_ifaddrs_step(struct ifaddrs *node, char *name, size_t name_len,
                                  unsigned char *addr, size_t addr_len,
                                  unsigned int *flags, unsigned int *code) {
    (void)addr_len;
    *code = 0;
    while (node != NULL) {
        struct ifaddrs *next = node->ifa_next;
        if (node->ifa_addr != NULL && node->ifa_addr->sa_family == AF_INET) {
            struct sockaddr_in *sin = (struct sockaddr_in *)node->ifa_addr;
            unsigned char *b = (unsigned char *)&sin->sin_addr;
            if ((b[0] | b[1] | b[2] | b[3]) != 0) {
                const char *n = node->ifa_name != NULL ? node->ifa_name : "";
                size_t i = 0;
                while (i + 1 < name_len && n[i] != '\0') {
                    name[i] = n[i];
                    i++;
                }
                name[i] = '\0';
                memcpy(addr, b, 4);
                *flags = (unsigned int)node->ifa_flags;
                *code = 1;
                return next;
            }
        }
        node = next;
    }
    return NULL;
}
