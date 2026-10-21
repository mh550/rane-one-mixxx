# Prints the name of the first Rane client reachable from a start port in `aconnect -l` output, or nothing.
# Used by tools/midi-send (when disarmed) and tools/replay (always); this file is the only copy of the walk.
#   aconnect -l | awk -v start=<client:port or empty> -v card=<card number or empty> -f tools/lib/rane-route.awk
# A seq port forwards to every port subscribed to it (Midi Through does so in the kernel, port by port), so follow
# its `Connecting To` subscriptions, transitively. A user client may pass what one of its ports receives out of
# another (a bridge, Mixxx itself), so reaching any port of a user client follows all of its ports. With `card`, the
# walk also starts at every port of that card's kernel seq client: a virtual device (snd-virmidi) forwards what is
# written to it to their subscribers.
/^client [0-9]+: / { c = $2; sub(":", "", c); n = $0; sub(/^client [0-9]+: \047/, "", n)
  sub(/\047 \[[^]]*\]$/, "", n); name[c] = n; user[c] = ($0 ~ /\[type=user/)
  if (card != "" && $0 ~ ("\\[type=kernel,card=" card "\\]$")) of_card[c] = 1; port = ""; next }
/^ +[0-9]+ \047/ { port = c ":" $1; ports[c] = ports[c] " " port; next }
/^\tConnecting To: / && port != "" {
  l = $0; sub(/^\t[^:]*: /, "", l); k = split(l, a, /, */)
  for (i = 1; i <= k; i++) { sub(/\[.*/, "", a[i]); to[port] = to[port] " " a[i] } }
END {
  head = 1; tail = 0
  if (start != "") { queue[++tail] = start; seen[start] = 1 }
  for (c in of_card) {
    k = split(ports[c], a, " "); for (i = 1; i <= k; i++) { queue[++tail] = a[i]; seen[a[i]] = 1 } }
  while (head <= tail) {
    p = queue[head++]; split(p, cp, ":")
    next_ports = to[p]; if (user[cp[1]]) next_ports = next_ports ports[cp[1]]
    k = split(next_ports, a, " ")
    for (i = 1; i <= k; i++) if (!(a[i] in seen)) { seen[a[i]] = 1; queue[++tail] = a[i] }
  }
  for (p in seen) { split(p, cp, ":"); if (tolower(name[cp[1]]) ~ /rane/) { print name[cp[1]]; exit } }
}
