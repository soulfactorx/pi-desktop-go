#!/bin/sh
# Tries pi-desktop-server where it will be used: in Termux, with Termux's own
# Node and the real Pi. Run by CI in termux/termux-docker.
#   test.sh <folder with pi-desktop-server and mock-llm.mjs>
set -eu
dir=$1
if [ -n "${TERMUX_TEST_INSTALL-1}" ]; then
	# The main mirror: pkg would pick any, one that is just being filled too.
	ln -sfn "$PREFIX/etc/termux/mirrors/default" "$PREFIX/etc/termux/chosen_mirrors"
	# While the mirror itself is being filled its lists don't fit together.
	i=0
	until yes | pkg upgrade -y >/dev/null 2>&1 && pkg install -y curl >/dev/null; do
		i=$((i + 1))
		[ $i -lt 8 ] || exit 1
		sleep 30
	done
fi
mkdir -p "$HOME/app" "$HOME/.pi/agent"
cp "$dir/pi-desktop-server" "$HOME/app/"
chmod 700 "$HOME/app/pi-desktop-server"
echo '{"providers":{"mock":{"baseUrl":"http://127.0.0.1:18080/v1","api":"openai-completions","apiKey":"x","models":[{"id":"m"}]}}}' >"$HOME/.pi/agent/models.json"
echo '{"defaultProvider":"mock","defaultModel":"m"}' >"$HOME/.pi/agent/settings.json"

export PI_DESKTOP_MATE_TELEGRAM_API=http://127.0.0.1:18080
at=http://127.0.0.1:34118
start() {
	"$HOME/app/pi-desktop-server" -no-open >"$HOME/app/log" 2>&1 &
	server=$!
	i=0
	until curl -s -o /dev/null $at/; do
		i=$((i + 1))
		[ $i -lt 50 ] || { cat "$HOME/app/log"; exit 1; }
		sleep 0.2
	done
}
call() { curl -s -b "$HOME/app/jar" -H 'Content-Type: application/json' -d "$2" "$at/api/call/$1"; }
must() { if echo "$2" | grep -q -- "$3"; then echo "ok: $1"; else echo "FAILED: $1: $2"; cat "$HOME"/.pi-desktop-go/pi/run/agentd.log || true; exit 1; fi; }

start
must "a stranger is turned away" "$(curl -s -o /dev/null -w '%{http_code}' $at/)" 401
address=$(grep -o 'http://[^ ]*' "$HOME/app/log")
must "the address lets a browser in" "$(curl -s -L -c "$HOME/app/jar" "$address")" 'id="root"'
terminal() { call OpenTerminal "[\"local\",{\"cwd\":\"$HOME\",\"kind\":\"$1\",\"cols\":80,\"rows\":24}]" | sed 's/.*"id":"\([^"]*\)".*/\1/'; }
finish() { # what a terminal printed in all, once what runs in it has ended
	i=0
	until call ReadTerminal "[\"local\",\"$1\",0]" | grep -q '"ended":true' || [ $i -gt 600 ]; do i=$((i + 1)); sleep 0.5; done
	call ReadTerminal "[\"local\",\"$1\",0]" | sed 's/.*"data":"\([^"]*\)".*/\1/' | base64 -d | tail -n 25
}
if [ -n "${TERMUX_TEST_INSTALL-1}" ]; then
	must "Pi is missing" "$(call PiStatus '["local"]')" '"install":"pkg install'
	finish "$(terminal install)"
	must "it is installed, with Node" "$(call PiStatus '["local"]')" '"version":"1.*"ok":true'
	npm install -g --ignore-scripts --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0 >/dev/null
	must "an older one is seen" "$(call PiStatus '["local"]')" '"version":"1.10.0"'
	finish "$(terminal update)"
	newest=$(call PiLatest '["local"]' | sed 's/.*"version":"\([^"]*\)".*/\1/')
	must "it updates itself" "$(call PiStatus '["local"]')" "\"version\":\"$newest\""
fi
echo "$(uname -m) Node $(node --version) Pi $(pi --version)"
node "$dir/mock-llm.mjs" &
llm=$!
login=$(call StartLogin '["local","anthropic","api_key"]' | sed 's/.*"id":"\([^"]*\)".*/\1/')
must "a key is asked for" "$(call ReadLogin "[\"local\",\"$login\",0]")" '"type":"secret"'
call AnswerLogin "[\"local\",\"$login\",1,\"sk-none\"]" >/dev/null
i=0
until call ReadLogin "[\"local\",\"$login\",1]" | grep -q '"ended":true' || [ $i -gt 60 ]; do i=$((i + 1)); sleep 0.5; done
must "and kept" "$(call Providers '["local"]' | sed 's/{"id"/\n&/g' | grep '"id":"anthropic"')" '"stored":"api_key"'
call Logout '["local","anthropic"]' >/dev/null
must "until it is removed" "$(cat "$HOME/.pi/agent/auth.json")" '^{}'
file="$HOME/.pi/agent/prompts/one.md"
call WriteText "[\"local\",{\"path\":\"$file\",\"text\":\"---\\ndescription: tried\\n---\\nhi\",\"mark\":\"\"}]" >/dev/null
must "Pi's resources are listed" "$(call Resources '["local",""]')" '"name":"one","description":"tried"'
call SwitchResource "[\"local\",{\"kind\":\"prompts\",\"path\":\"$file\",\"on\":false}]" >/dev/null
must "one is turned off" "$(cat "$HOME/.pi/agent/settings.json")" '"-prompts/one.md"'
mkdir -p "$HOME/pack/skills/s"
echo '{"name":"pack","version":"1.0.0"}' >"$HOME/pack/package.json"
printf -- '---\nname: packed\ndescription: d\n---\n' >"$HOME/pack/skills/s/SKILL.md"
run=$(call OpenTerminal "[\"local\",{\"cwd\":\"$HOME\",\"kind\":\"package\",\"args\":[\"install\",\"$HOME/pack\"],\"cols\":80,\"rows\":24}]" | sed 's/.*"id":"\([^"]*\)".*/\1/')
finish "$run"
must "a package is installed" "$(call Resources '["local",""]')" '"name":"packed"'
must "npm's packages for Pi are found" "$(call SearchPackages '["",0]')" '"packages":\[{"name"'
must "Pi and Node are found" "$(call PiStatus '["local"]')" '"source":"path"'
opened=$(call OpenSession "[\"local\",{\"cwd\":\"$HOME\"}]")
must "a conversation opens" "$opened" '"state":"running"'
id=$(echo "$opened" | sed 's/.*"sessionId":"\([^"]*\)".*/\1/')
must "Pi takes a prompt" "$(call Send "[\"local\",\"$id\",{\"type\":\"prompt\",\"message\":\"안녕\"}]")" '"success":true'
must "the answer streams" "$(timeout 15 curl -sN -b "$HOME/app/jar" "$at/api/stream?host=local&session=$id" | timeout 12 sed '/agent_settled\|답합니다"/q')" '답합니다'
must "a command runs" "$(call Send "[\"local\",\"$id\",{\"type\":\"bash\",\"command\":\"echo from-\$((40+2))\"}]")" 'from-42'
send() { call Send "[\"local\",\"$id\",$1]"; }

must "usage is told" "$(send '{"type":"get_session_stats"}')" '"contextUsage"'
send '{"type":"set_session_name","name":"이름"}' >/dev/null
must "the history has it" "$(call History '["local",""]')" '"name":"이름"'
entry=$(send '{"type":"get_fork_messages"}' | sed 's/.*"entryId":"\([^"]*\)".*/\1/')
must "to another place in the tree" "$(send "{\"type\":\"prompt\",\"message\":\"/desktop:tree {\\\"target\\\":\\\"$entry\\\"}\"}")" '"handled"'
case "$(send '{"type":"get_messages"}')" in *답합니다*) echo "FAILED: still in the old place"; exit 1 ;; esac
echo '{"providers":{"mock":{"baseUrl":"http://127.0.0.1:18080/v1","api":"openai-completions","apiKey":"x","models":[{"id":"m"},{"id":"added"}]}}}' >"$HOME/.pi/agent/models.json"
send '{"type":"prompt","message":"/desktop:models"}' >/dev/null
must "models are read again" "$(send '{"type":"get_available_models"}')" '"id":"added"'

# The agent: it asks before it runs a command, and keeps what it knows. Then
# its scheduler does what is planned, which is no conversation.
opened=$(call OpenSession "[\"local\",{\"cwd\":\"$HOME\",\"space\":\"agent\"}]")
must "an agent's conversation opens" "$opened" '"space":"agent"'
agent=$(echo "$opened" | sed 's/.*"sessionId":"\([^"]*\)".*/\1/')
call Send "[\"local\",\"$agent\",{\"type\":\"prompt\",\"message\":\"실행해: touch $HOME/made\"}]" >/dev/null
asked=$(timeout 25 curl -sN -b "$HOME/app/jar" "$at/api/stream?host=local&session=$agent" | timeout 20 sed '/extension_ui_request.*승인 요청/q' | grep '승인 요청')
must "it asks before it runs a command" "$asked" 'touch'
[ ! -e "$HOME/made" ] || { echo "FAILED: it ran unasked"; exit 1; }
question=$(printf %s "$asked" | sed -n 's/.*"id":"\([^"]*\)","method":"select".*/\1/p')
call Answer "[\"local\",\"$agent\",{\"id\":\"$question\",\"value\":\"이번만 허용\"}]" >/dev/null
i=0
until [ -e "$HOME/made" ] || [ $i -gt 40 ]; do i=$((i + 1)); sleep 0.5; done
must "and does once it may" "$(ls "$HOME")" made
call CloseSession "[\"local\",\"$agent\"]" >/dev/null
agent() { call AgentCall "[\"local\",{\"name\":\"$1\",\"args\":$2}]"; }
agent kbSave '[null,{"type":"user","title":"아는 것","content":"본문"}]' >/dev/null
must "it knows what it was told" "$(agent kbList '[]')" '"title":"아는 것"'
due=$(node -p 'new Date(Date.now() + 1000).toISOString()')
echo "{\"schedules\":[{\"id\":\"s\",\"title\":\"정리\",\"instruction\":\"정리해\",\"cwd\":\"$HOME\",\"kind\":\"once\",\"at\":\"$due\",\"nextRun\":\"$due\",\"enabled\":true,\"createdAt\":\"$due\"}]}" >"$HOME/.pi-desktop-go/agent/data/schedules.json"
i=0
until grep -q '"status": "done"' "$HOME"/.pi-desktop-go/agent/data/tasks/*.json 2>/dev/null || [ $i -gt 90 ]; do i=$((i + 1)); sleep 1; done
must "what is planned is done" "$(agent listTasks '[]')" '"status":"done".*답합니다'

mkdir -p "$HOME/repo"
(cd "$HOME/repo" && git init -q && git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m first)

# A conversation goes to another computer as a file, with its folder.
echo changed >"$HOME/repo/c.txt"
opened=$(call OpenSession "[\"local\",{\"cwd\":\"$HOME/repo\"}]")
moving=$(echo "$opened" | sed 's/.*"sessionId":"\([^"]*\)".*/\1/')
call Send "[\"local\",\"$moving\",{\"type\":\"prompt\",\"message\":\"옮길 말\"}]" >/dev/null
i=0
until grep -q '답합니다' "$HOME"/.pi/agent/sessions/*repo--/*.jsonl 2>/dev/null || [ $i -gt 60 ]; do i=$((i + 1)); sleep 0.5; done
packed=$(call MovePack "[\"local\",{\"path\":\"$(ls "$HOME"/.pi/agent/sessions/*repo--/*.jsonl)\",\"content\":\"all\",\"fullHistory\":true,\"password\":\"pw\"}]")
must "a conversation is packed" "$packed" '"encrypted":true'
part=$(call MoveRead "[\"local\",\"$(echo "$packed" | sed 's/.*"id":"\([A-Z0-9]*\)".*/\1/')\",0]" | sed 's/.*"data":"\([^"]*\)".*/\1/')
into=$(call MoveBegin '["local"]' | tr -d '"\n')
call MoveWrite "[\"local\",{\"id\":\"$into\",\"offset\":0,\"data\":\"$part\"}]" >/dev/null
must "and needs its password" "$(call MoveLook "[\"local\",{\"id\":\"$into\"}]")" '"locked":true'
must "it is unpacked elsewhere" "$(call MoveUnpack "[\"local\",{\"id\":\"$into\",\"password\":\"pw\",\"to\":\"~/elsewhere\"}]")" '"cwd":".*/elsewhere"'
must "with what was not committed" "$(cat "$HOME/elsewhere/c.txt")" changed
must "and is among the conversations there" "$(call History '["local",""]')" '"cwd":"[^"]*/elsewhere"'
call CloseSession "[\"local\",\"$moving\"]" >/dev/null
rm "$HOME/repo/c.txt"

# Mate: a duty only looks and is stopped where it may not go; one that mends
# does so beside the folder until it is applied; the phone is told, and can
# stop it all, which only the app undoes.
mate() { call MateCall "[\"local\",{\"name\":\"$1\",\"args\":$2}]"; }
until_mate() { # until_mate <what> <pattern>
	i=0
	until mate overview '[]' | grep -q -- "$2" || [ $i -gt 90 ]; do i=$((i + 1)); sleep 1; done
	must "$1" "$(mate overview '[]')" "$2"
}
duty() { mate saveDuty "[{\"id\":\"\",\"name\":\"$1\",\"enabled\":true,\"cwd\":\"$HOME/repo\",\"prompt\":\"$2\",\"profile\":\"$3\",\"trigger\":{\"kind\":\"manual\"},\"createdAt\":0}]" | sed 's/.*"id":"\([^"]*\)".*/\1/'; }
mate runNow "[\"$(duty looks '실행해: curl http://x.y' propose)\"]" >/dev/null
until_mate "a duty is stopped where it may not go, and Mate asks" '"kind":"question"'
mate runNow "[\"$(duty mends '고쳐: b.txt' act)\"]" >/dev/null
until_mate "a duty mends" '"title":"mends'
[ ! -e "$HOME/repo/b.txt" ] || { echo "FAILED: it wrote to the folder itself"; exit 1; }
item=$(node -e 'const o = JSON.parse(process.argv[1]); console.log(o.inbox.find((i) => i.title.startsWith("mends")).id)' "$(mate overview '[]')")
mate applyChange "[\"$item\"]" >/dev/null
must "which comes into the folder when applied" "$(cat "$HOME/repo/b.txt")" '고침'
must "the bot is known" "$(mate phoneSetToken '["123456789:AAAAAAAAAAAAAAAAAAAAAAAA"]')" '"botName":"mate_bot"'
must "its token is only the user's" "$(ls -l "$HOME/.pi-desktop-go/pi/telegram.json" "$HOME/.pi-desktop-go/telegram.json" 2>/dev/null)" '^-rw-------'
code=$(mate phonePair '[]' | sed 's/.*"pairingCode":"\([0-9]*\)".*/\1/')
said() { # said <what> <pattern>: what the phone gets
	i=0
	until curl -s http://127.0.0.1:18080/said | grep -q -- "$2" || [ $i -gt 60 ]; do i=$((i + 1)); sleep 0.5; done
	must "$1" "$(curl -s http://127.0.0.1:18080/said)" "$2"
}
curl -s -d "/start $code" http://127.0.0.1:18080/say
said "the phone is paired" '연결했어요'
curl -s -d "안녕" http://127.0.0.1:18080/say
said "Mate answers on the phone" '답합니다'
kill -9 "$(mate overview '[]' | sed 's/.*"pid":\([0-9]*\).*/\1/')"
sleep 1
curl -s -d "/stop" http://127.0.0.1:18080/say
until_mate "after its program died, the phone stops Mate" '"lock":{'
mate emergencyUnlock '["잠금 해제"]' >/dev/null
mate phoneRemove '[]' >/dev/null
must "and the app lets it go on" "$(mate chatSend '["다시"]'; sleep 3; mate overview '[]')" '"text":"다시"'

read_all() { # what a terminal printed, once it has $2 in it
	i=0
	while [ $i -lt 40 ]; do
		i=$((i + 1))
		out=$(call ReadTerminal "[\"local\",\"$1\",0]" | sed 's/.*"data":"\([^"]*\)".*/\1/' | base64 -d)
		case "$out" in *"$2"*) break ;; esac
		sleep 0.5
	done
	echo "$out"
}
shell=$(terminal shell)
call WriteTerminal "[\"local\",\"$shell\",\"echo in-\$((40+2)) \$(tty)\\r\"]" >/dev/null
must "a shell has a terminal" "$(read_all "$shell" "in-42 /dev/")" 'in-42 /dev/'
screen=$(terminal pi)
read_all "$screen" '(mock)' >/dev/null
sleep 1
call WriteTerminal "[\"local\",\"$screen\",\"/login\\r\"]" >/dev/null
must "Pi's own screen signs in" "$(read_all "$screen" 'authentication')" 'authentication'
call CloseTerminal "[\"local\",\"$screen\"]" >/dev/null

# Google's push service is reached (its name found, its certificate known),
# and tells that there is no such browser.
key=$(call PushKey '[]' | tr -d '"\n')
must "a browser subscribes to notices" "$(call PushSubscribe "[{\"endpoint\":\"https://fcm.googleapis.com/fcm/send/none\",\"keys\":{\"auth\":\"MDEyMzQ1Njc4OWFiY2RlZg\",\"p256dh\":\"$key\"}}]")" null
must "the push service is reached" "$(call TestNotice '[]')" '그만두었습니다\|거절했습니다'

kill $server
wait $server || true
start
must "the terminal outlives it too" "$(call Terminals '["local"]')" "$shell"
call CloseTerminal "[\"local\",\"$shell\"]" >/dev/null
must "the conversation outlives the server" "$(call Sessions '["local"]')" "$id"
call CloseSession "[\"local\",\"$id\"]" >/dev/null
kill $server
wait $server || true

# An older version finds the release in $dir/release and starts it in its
# own place; a conversation goes on meanwhile.
if [ -d "$dir/release" ]; then
	new=$("$HOME/app/pi-desktop-server" -version)
	node -e '
		const { createReadStream } = require("fs");
		require("http").createServer((q, r) => createReadStream(process.argv[1] + "/" + q.url.split("/").pop()).on("error", () => r.writeHead(404).end()).pipe(r)).listen(18081, "127.0.0.1");
	' "$dir/release" &
	files=$!
	cp "$dir/older/pi-desktop-server" "$HOME/app/pi-desktop-server.x"
	mv "$HOME/app/pi-desktop-server.x" "$HOME/app/pi-desktop-server"
	chmod 700 "$HOME/app/pi-desktop-server"
	export PI_DESKTOP_GO_RELEASES=http://127.0.0.1:18081
	start
	# As a page that is looked at does: without one it would not wait to be told.
	call Sessions '["local"]' >/dev/null
	must "an older version runs" "$(call UpdateStatus '[]')" '"version":"0.0.1"'
	id=$(call OpenSession "[\"local\",{\"cwd\":\"$HOME\"}]" | sed 's/.*"sessionId":"\([^"]*\)".*/\1/')
	i=0
	until call UpdateStatus '[]' | grep -q ready || [ $i -gt 100 ]; do i=$((i + 1)); sleep 0.3; done
	must "it fetches the newer one" "$(call UpdateStatus '[]')" "\"ready\":\"$new\""
	must "and starts it" "$(call ApplyUpdate '[]')" null
	i=0
	until call UpdateStatus '[]' | grep -q "\"version\":\"$new\"" || [ $i -gt 50 ]; do i=$((i + 1)); sleep 0.3; done
	must "which is there now" "$(call UpdateStatus '[]')" "\"version\":\"$new\""
	must "with the conversation" "$(call Sessions '["local"]')" "$id"
	kill -0 $server

	# From another device: with the password, over TLS, and not without.
	password=$(call NewPassword '[false]' | tr -d '"')
	call SetAccess '[true]' >/dev/null
	door=$(call Access '[]' | sed 's/.*"\(https:[^"]*\)".*/\1/')
	must "it opens to other devices" "$door" "https://"
	afar() { curl -sk --noproxy '*' -b "$HOME/app/afar" -c "$HOME/app/afar" -H 'Content-Type: application/json' -d "$2" "$door/api/$1"; }
	must "which need the password" "$(afar call/Sessions '["local"]')" "로그인이 필요합니다"
	afar login "{\"password\":\"$password\"}" >/dev/null
	must "and then see the conversation" "$(afar call/Sessions '["local"]')" "$id"
	call SetAccess '[false]' >/dev/null
	call CloseSession "[\"local\",\"$id\"]" >/dev/null

	# From the phone to a Linux computer: its daemon comes from the release.
	# (In a file, as the container keeps no variables from outside.)
	if [ -f "$dir/ssh" ]; then
		pkg install -y openssh >/dev/null
		mkdir -p "$HOME/.ssh"
		cat "$dir/key" >"$HOME/.ssh/id_ed25519"
		chmod 600 "$HOME/.ssh/id_ed25519"
		call SaveHost "[\"\",{\"name\":\"pc\",\"target\":\"$(cat "$dir/ssh")\"}]" >/dev/null
		must "a computer is reached over SSH, with its Pi" "$(call PiStatus '["ssh:pc"]')" '"cliPath":"/'
		far=$(call OpenSession '["ssh:pc",{"cwd":"/tmp"}]' | sed 's/.*"sessionId":"\([^"]*\)".*/\1/')
		must "a command runs there" "$(call Send "[\"ssh:pc\",\"$far\",{\"type\":\"bash\",\"command\":\"uname -o\"}]")" 'GNU/Linux'
		call CloseSession "[\"ssh:pc\",\"$far\"]" >/dev/null
	fi
	kill $server $files
fi
kill $llm
echo "all ok"
