#include <arpa/inet.h>
#include <ifaddrs.h>
#include <netinet/in.h>
#include <stdlib.h>
#include <sys/socket.h>

int drop_mdns_setup(int fd, unsigned int iface_bits) {
    int one = 1;
    if (setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one)) != 0) {
        return -1;
    }
#ifdef SO_REUSEPORT
    if (setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &one, sizeof(one)) != 0) {
        return -1;
    }
#endif
#ifdef IP_MULTICAST_ALL
    int zero = 0;
    if (setsockopt(fd, IPPROTO_IP, IP_MULTICAST_ALL, &zero, sizeof(zero)) != 0) {
        return -1;
    }
#endif
    struct in_addr iface;
    iface.s_addr = htonl(iface_bits);
    if (setsockopt(fd, IPPROTO_IP, IP_MULTICAST_IF, &iface, sizeof(iface)) != 0) {
        return -1;
    }
    return 0;
}

int drop_mdns_prefix(unsigned int addr_bits) {
    struct ifaddrs *head = NULL;
    if (getifaddrs(&head) != 0) {
        return -1;
    }
    int result = -1;
    for (struct ifaddrs *p = head; p != NULL; p = p->ifa_next) {
        if (p->ifa_addr == NULL || p->ifa_addr->sa_family != AF_INET || p->ifa_netmask == NULL) {
            continue;
        }
        struct sockaddr_in *sin = (struct sockaddr_in *)p->ifa_addr;
        if (ntohl(sin->sin_addr.s_addr) != addr_bits) {
            continue;
        }
        struct sockaddr_in *mask = (struct sockaddr_in *)p->ifa_netmask;
        unsigned int m = ntohl(mask->sin_addr.s_addr);
        int count = 0;
        while (m != 0) {
            count += (int)(m & 1u);
            m >>= 1;
        }
        result = count;
        break;
    }
    freeifaddrs(head);
    return result;
}
