# pi-desktop-go

[Pi 코딩 에이전트](https://pi.dev)의 데스크톱 앱입니다. [pi-desktop](https://github.com/soulfactorx/pi-desktop)(Electron)을 Go, [Wails v3](https://v3.wails.io), React로 다시 만드는 중입니다.

지금은 **M1(채팅)** 단계입니다. 창이나 앱을 닫아도 진행 중인 답이 이어지고, 지난 대화 다시 열기, 대화의 갈래, 모델 고르기, 이미지 첨부, 터미널을 쓸 수 있습니다. 다음 단계는 [docs/DESIGN.md](docs/DESIGN.md)에 있습니다.

## 필요한 것

- **실행**: Node.js 22.19 이상, Pi (`npm install -g @earendil-works/pi-coding-agent`)
  - Linux: GTK 4.14 이상과 WebKitGTK 6.0 (Ubuntu 24.04 이상)
  - Windows: WebView2 (Windows 11에는 들어 있음)
- **빌드**: Go 1.26 이상, Node.js 22 이상
  - Linux: `sudo apt install libgtk-4-dev libwebkitgtk-6.0-dev`
  - macOS: Xcode 명령줄 도구

## 빌드

```sh
go run ./cmd/build                          # build/bin/pi-desktop
go run ./cmd/build -os windows -arch amd64  # Windows용은 어디서나 빌드됩니다
```

### Android (Termux)

창 없이 데몬과 웹 화면만 켜는 `pi-desktop-server`를 씁니다. 같은 휴대폰의 브라우저로 봅니다.

```sh
go run ./cmd/build -server -os android -arch arm64   # PC에서 빌드. CI의 Artifacts에도 있습니다
```

Termux에서([GitHub나 F-Droid 판](https://github.com/termux/termux-app#installation)):

```sh
pkg upgrade && pkg install nodejs-lts
npm install -g --ignore-scripts @earendil-works/pi-coding-agent
install -m 700 pi-desktop-server $PREFIX/bin/
pi-desktop-server
```

처음에는 폴더를 열고 대화 메뉴의 "Pi 로그인"에서 모델에 로그인합니다.

작업이 끝나거나 Pi가 물으면 휴대폰 알림이 옵니다. 화면 목록 아래의 "작업이 끝나면 알림 받기"를 한 번 누르면 켜집니다. 브라우저의 푸시 서비스(Chrome은 구글)를 거치므로 탭을 닫아도 오지만, 서버가 켜져 있고 인터넷에 붙어 있어야 합니다. 내용은 암호화해 보냅니다. [Termux:API 앱](https://github.com/termux/termux-api#installation)과 `pkg install termux-api`가 있으면 인터넷 없이 Termux의 알림으로 옵니다. 없어도 됩니다.

브라우저가 열리지 않으면 화면에 나온 주소를 여세요. 주소에 붙은 열쇠가 있어야 들어갈 수 있습니다. 휴대폰의 다른 앱도 `127.0.0.1`에 닿을 수 있기 때문입니다.

## 개발

```sh
go run ./cmd/build -host    # 데몬 프로그램 (처음과, 데몬을 고쳤을 때)
go run ./cmd/devserver      # http://127.0.0.1:34117
cd frontend && npm run dev  # 화면을 고치며 볼 때
```

테스트:

```sh
go test ./...
cd frontend && npm test     # 이벤트를 화면 상태로 바꾸는 부분
cd e2e && npm test          # 브라우저로 화면 전체 (먼저 npm ci, frontend 빌드)
scripts/conformance/run.sh <pi-desktop 폴더> internal/hostbin/bin/pi-desktop-host
```

마지막 것은 pi-desktop의 데몬 테스트를 이 데몬에 그대로 돌립니다. 실제 Pi도 함께 시험합니다.

## 데이터

`~/.pi-desktop-go/pi`에 둡니다(`PI_DESKTOP_GO_HOME`으로 바꿀 수 있음). Pi의 설정과 대화 파일은 `~/.pi/agent`에 그대로 있어 Pi CLI, pi-desktop과 함께 씁니다. 문제가 생기면 `run/agentd.log`를 보세요.

## 라이선스

MIT. 채팅 상태 코드와 아이콘은 pi-desktop(MIT)에서 가져왔습니다.
