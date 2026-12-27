#!/usr/bin/env bash
# Runs lastpass-signing.sh against the stub lpass in test/stub with throwaway
# keys, so no LastPass account is needed.
#
#   android/scripts/test/test-lastpass-signing.sh
set -euo pipefail

TEST_DIR="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$TEST_DIR/../lastpass-signing.sh"
STUB_DIR="$TEST_DIR/stub"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT
failures=0

# Makes a fresh vault and a PKCS12 keystore <dir>/key.jks with its password in <dir>/key.jks.password.
setup_case() {
	CASE_DIR="$WORK_DIR/$1"
	mkdir -p "$CASE_DIR/vault" "$CASE_DIR/keys"
	export LPASS_STUB_VAULT="$CASE_DIR/vault" LPASS_STUB_LOGGED_IN=1
	printf 'test-password-%s' "$1" > "$CASE_DIR/keys/key.jks.password"
	openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$1" \
		-keyout "$CASE_DIR/keys/key.pem" -out "$CASE_DIR/keys/cert.pem" 2>/dev/null
	openssl pkcs12 -export -inkey "$CASE_DIR/keys/key.pem" -in "$CASE_DIR/keys/cert.pem" \
		-passout "file:$CASE_DIR/keys/key.jks.password" -out "$CASE_DIR/keys/key.jks"
}

# Runs lastpass-signing.sh with the stub lpass first on PATH; its output goes to $CASE_DIR/out.
run_script() {
	PATH="$STUB_DIR:$PATH" "$SCRIPT" "$@" > "$CASE_DIR/out" 2>&1
}

# Runs the stub lpass directly.
run_lpass() {
	PATH="$STUB_DIR:$PATH" lpass "$@"
}

# Records a failed expectation.
fail() {
	echo "  FAIL: $1" >&2
	[[ ! -s "$CASE_DIR/out" ]] || sed 's/^/    | /' "$CASE_DIR/out" >&2
	failures=$((failures + 1))
}

# Prints the stored note of an entry.
stored_note() {
	run_lpass show --sync=now --notes "$1"
}

test_backup_stores_plain_secure_note() {
	echo "If backup is given a keystore and its password, it should store a plain secure note that holds both"
	setup_case backup
	run_script backup tky-test "$CASE_DIR/keys/key.jks" || { fail "backup exited non-zero"; return; }
	local note
	note=$(stored_note Signing/tky-test) || { fail "no note Signing/tky-test"; return; }
	[[ "$note" != NoteType:* ]] || fail "the note has a note type"
	grep -qx "Password: test-password-backup" <<<"$note" || fail "the note lacks the password"
	grep -qx "Keystore-Base64: $(base64 < "$CASE_DIR/keys/key.jks" | tr -d '\n')" <<<"$note" ||
		fail "the note lacks the keystore"
	grep -qE '^Certificate-SHA256: [0-9a-f]{64}$' <<<"$note" || fail "the note lacks the certificate SHA-256"
}

test_backup_refuses_existing_note() {
	echo "If the note already exists, backup should refuse and leave it as it is"
	setup_case existing
	printf 'old note' | run_lpass add --sync=now --non-interactive --notes Signing/tky-test
	if run_script backup tky-test "$CASE_DIR/keys/key.jks"; then fail "backup exited zero"; fi
	[[ "$(stored_note Signing/tky-test)" == "old note" ]] || fail "the note changed"
}

test_backup_refuses_wrong_password() {
	echo "If the password file does not open the keystore, backup should refuse and store nothing"
	setup_case wrong-password
	printf 'wrong' > "$CASE_DIR/keys/wrong.password"
	if run_script backup tky-test "$CASE_DIR/keys/key.jks" "$CASE_DIR/keys/wrong.password"; then
		fail "backup exited zero"
	fi
	if stored_note Signing/tky-test >/dev/null 2>&1; then fail "a note was stored"; fi
}

test_backup_refuses_when_logged_out() {
	echo "If lpass is not logged in, backup should refuse"
	setup_case logged-out
	export LPASS_STUB_LOGGED_IN=0
	if run_script backup tky-test "$CASE_DIR/keys/key.jks"; then fail "backup exited zero"; fi
	grep -q "not logged in" "$CASE_DIR/out" || fail "no login hint"
}

test_restore_round_trip() {
	echo "If restore reads a note made by backup, it should recreate the same keystore and password file"
	setup_case restore
	run_script backup tky-test "$CASE_DIR/keys/key.jks" || { fail "backup exited non-zero"; return; }
	run_script restore tky-test "$CASE_DIR/restored/key.jks" || { fail "restore exited non-zero"; return; }
	cmp -s "$CASE_DIR/keys/key.jks" "$CASE_DIR/restored/key.jks" || fail "the keystore differs"
	cmp -s "$CASE_DIR/keys/key.jks.password" "$CASE_DIR/restored/key.jks.password" || fail "the password differs"
}

test_restore_refuses_to_overwrite() {
	echo "If the keystore to restore already exists, restore should refuse and keep it"
	setup_case overwrite
	run_script backup tky-test "$CASE_DIR/keys/key.jks" || { fail "backup exited non-zero"; return; }
	printf 'local' > "$CASE_DIR/keys/other.jks"
	if run_script restore tky-test "$CASE_DIR/keys/other.jks"; then fail "restore exited zero"; fi
	[[ "$(cat "$CASE_DIR/keys/other.jks")" == "local" ]] || fail "the keystore was overwritten"
}

test_stub_rejects_unknown_note_type() {
	echo "If lpass add is given a note type the real CLI does not know, the stub should reject it"
	setup_case stub-note-type
	if printf 'x' | run_lpass add --sync=now --non-interactive --note-type=generic --notes Signing/x > "$CASE_DIR/out" 2>&1; then
		fail "the stub accepted --note-type=generic"
	fi
	grep -q "Valid values for TYPE" "$CASE_DIR/out" || fail "no list of valid note types"
}

test_backup_stores_plain_secure_note
test_backup_refuses_existing_note
test_backup_refuses_wrong_password
test_backup_refuses_when_logged_out
test_restore_round_trip
test_restore_refuses_to_overwrite
test_stub_rejects_unknown_note_type

if ((failures)); then
	echo "$failures expectation(s) failed" >&2
	exit 1
fi
echo "All lastpass-signing.sh tests passed"
