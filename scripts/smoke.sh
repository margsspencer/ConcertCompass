#!/usr/bin/env bash
# End-to-end check against a running `npm run dev` (http://localhost:8787). Uses a fresh user each run.
B=${BASE:-http://localhost:8787}; J=$(mktemp); U="smoke$RANDOM@example.com"; fail=0
req() { curl -s -b "$J" -c "$J" -H 'Content-Type: application/json' "$@"; }
cred() { printf '{"email":"%s","password":"%s"}' "$U" "$1"; }
code() { req -o /dev/null -w '%{http_code}' "$@"; }
check() { if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1: expected [$3] got [$2]"; fail=1; fi; }
jq_() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(eval(process.argv[1]))})' "$1"; }

check "unauthenticated /api/me is 401" "$(curl -s -o /dev/null -w '%{http_code}' $B/api/me)" 401
check "weak password rejected" "$(code -X POST $B/api/auth/register -d "$(cred short)")" 400
check "register" "$(code -X POST $B/api/auth/register -d "$(cred hunter2hunter2)")" 201
check "duplicate email rejected" "$(code -X POST $B/api/auth/register -d "$(cred hunter2hunter2)")" 409

# Reset demo data to the provider's state so the run is repeatable
req -X POST $B/api/dev/refresh >/dev/null
req -X POST $B/api/dev/simulate -d '{"concert_id":1,"action":"seller-up"}' >/dev/null

# Winston-Salem (id 1), 100 mi radius, $60 ceiling
req -X PATCH $B/api/me/preferences -d '{"city_id":1,"radius_miles":100,"price_ceiling":60}' >/dev/null
req -X POST $B/api/me/streaming -d '{"provider":"spotify"}' >/dev/null
N=$(req $B/api/me | jq_ 'j.artists.length'); check "spotify link flags 4 artists" "$N" 4

CONCERTS=$(req "$B/api/concerts")
id_of() { echo "$CONCERTS" | jq_ "j.find(c=>c.artist==='$1'&&c.venue==='$2')?.id"; }
ALLC=$(req "$B/api/concerts?scope=all")
idall() { echo "$ALLC" | jq_ "j.find(c=>c.artist==='$1'&&c.venue==='$2').id"; }
check "nearby list has distance on every row" "$(echo "$CONCERTS" | jq_ 'j.every(c=>typeof c.distance_miles==="number"&&c.distance_miles<=100)')" true

# Dusty Hollow @ Motorco (Durham, ~70mi, $30, onsale in future, flagged) -> alert once, only after on-sale
DH=$(idall 'Dusty Hollow Band' 'Motorco Stage')
req -X POST $B/api/dev/run-engine >/dev/null
check "no alerts before any on-sale" "$(req $B/api/alerts | jq_ 'j.length')" 0
req -X POST $B/api/dev/simulate -d "{\"concert_id\":$DH,\"action\":\"onsale\"}" >/dev/null
check "one alert after on-sale" "$(req $B/api/alerts | jq_ 'j.length')" 1
req -X POST $B/api/dev/run-engine >/dev/null; req -X POST $B/api/dev/run-engine >/dev/null
check "engine is idempotent (still 1 alert)" "$(req $B/api/alerts | jq_ 'j.length')" 1
check "alert has distance + price note + link" "$(req $B/api/alerts | jq_ 'const a=j[0];a.distance_miles>0&&a.price_note==="From $30"&&a.ticket_url.startsWith("https://")')" true

# Neon Parade @ Atlanta (flagged, on-sale later): out of radius -> no alert
NP=$(idall 'Neon Parade' 'Terminal Ballroom')
req -X POST $B/api/dev/simulate -d "{\"concert_id\":$NP,\"action\":\"onsale\"}" >/dev/null
check "outside radius -> no alert" "$(req $B/api/alerts | jq_ 'j.length')" 1

# Over price ceiling: Mariah Linden @ Piedmont Arena ($89, local, flagged) already on sale before flagging -> put on sale now
ML=$(idall 'Mariah Linden' 'Piedmont Arena')
req -X POST $B/api/dev/simulate -d "{\"concert_id\":$ML,\"action\":\"onsale\"}" >/dev/null
check "over price ceiling -> no alert" "$(req $B/api/alerts | jq_ 'j.length')" 1

# Unflagged artist: Oriel Wren @ Ziggy's (on sale, not flagged) -> no alert even if re-put on sale
OW=$(echo "$ALLC" | jq_ "j.find(c=>c.artist==='Oriel Wren'&&c.venue.startsWith('Ziggy')).id")
req -X POST $B/api/dev/simulate -d "{\"concert_id\":$OW,\"action\":\"onsale\"}" >/dev/null
check "unflagged artist -> no alert" "$(req $B/api/alerts | jq_ 'j.length')" 1

# Unknown on-sale date + price: Juno Vale @ Bowery Cellar (NYC, null date) is out of radius anyway; flag manually & widen radius
req -X POST $B/api/me/artists -d '{"name":"Juno Vale","genre":"pop"}' >/dev/null
req -X PATCH $B/api/me/preferences -d '{"radius_miles":1000,"price_ceiling":null}' >/dev/null
req -X POST $B/api/dev/run-engine >/dev/null
check "unconfirmed on-sale date -> no alert for Juno Vale NYC" "$(req $B/api/alerts | jq_ 'j.filter(a=>a.artist==="Juno Vale"&&a.venue==="Bowery Cellar").length')" 0

# Seller down -> held; seller up -> alert
LE=$(idall 'Juno Vale' 'Red Oak Amphitheater')
req -X POST $B/api/dev/simulate -d "{\"concert_id\":$LE,\"action\":\"seller-down\"}" >/dev/null
req -X POST $B/api/dev/simulate -d "{\"concert_id\":$LE,\"action\":\"onsale\"}" >/dev/null
check "seller unreachable -> held, no alert" "$(req $B/api/alerts | jq_ 'j.filter(a=>a.artist==="Juno Vale").length')" 0
req -X POST $B/api/dev/simulate -d "{\"concert_id\":$LE,\"action\":\"seller-up\"}" >/dev/null
check "seller back -> alert sent on retry" "$(req $B/api/alerts | jq_ 'j.filter(a=>a.artist==="Juno Vale").length')" 1

# Email off -> dashboard only
req -X PATCH $B/api/me/preferences -d '{"email_alerts":false}' >/dev/null
CS=$(idall 'Cinder & Salt' 'Neighborhood Hall')
req -X POST $B/api/me/artists -d '{"name":"Cinder & Salt"}' >/dev/null
req -X POST $B/api/dev/simulate -d "{\"concert_id\":$CS,\"action\":\"onsale\"}" >/dev/null
check "email off -> alert recorded as skipped" "$(req $B/api/alerts | jq_ 'j.find(a=>a.artist==="Cinder & Salt")?.email_status')" skipped

# Save + cancel -> update alert
req -X PUT $B/api/saved/$DH -d '{"remind_days":3}' >/dev/null
req -X POST $B/api/dev/simulate -d "{\"concert_id\":$DH,\"action\":\"cancel\"}" >/dev/null
check "saved + cancelled -> update alert" "$(req $B/api/alerts | jq_ 'j.filter(a=>a.kind==="update").length')" 1

# Broken link report
AID=$(req $B/api/alerts | jq_ 'j.find(a=>a.kind==="onsale").id')
check "report broken link" "$(req -X POST $B/api/alerts/$AID/report-link | jq_ 'j.ticket_url.startsWith("https://")')" true

# Recommendations never create alerts, and separate from alerts
check "recommendations endpoint shape" "$(req $B/api/recommendations | jq_ 'Array.isArray(j.similar)&&Array.isArray(j.small_venues)')" true

# Unlink removes imported artists, keeps manual
req -X DELETE $B/api/me/streaming >/dev/null
check "unlink deletes imported artists (only manual remain)" "$(req $B/api/me | jq_ 'j.artists.every(a=>a.source==="manual")&&j.artists.length===2')" true

# Logout
req -X POST $B/api/auth/logout >/dev/null
check "logged out -> 401" "$(req -o /dev/null -w '%{http_code}' $B/api/me)" 401
check "login works" "$(code -X POST $B/api/auth/login -d "$(cred hunter2hunter2)")" 200
check "wrong password rejected" "$(code -X POST $B/api/auth/login -d "$(cred nope-nope-nope)")" 401
exit $fail
