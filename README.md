# pi-desktop-go

[Pi 코딩 에이전트](https://pi.dev)의 데스크톱 앱입니다. [pi-desktop](https://github.com/soulfactorx/pi-desktop)(Electron)을 Go, [Wails v3](https://v3.wails.io), React로 다시 만드는 중입니다.

설계한 단계(M0~M6)를 모두 만들었습니다. 목록 위에서 **Agent**를 고르면 파일을 바꾸거나 명령을 실행하기 전에 묻고, 알게 된 것을 기억하고, 정해 둔 때에 일하는 Pi와 대화합니다. **Mate**는 기기에 머물면서 맡긴 임무를 정한 때에 하고, 고친 것은 적용하기 전에 묻습니다. Pi 설치와 업데이트, 구독 계정이나 API 키 로그인, 모델과 설정, 확장과 스킬, 패키지 설치를 화면에서 하고, 다른 컴퓨터로 복사합니다. 창이나 앱을 닫아도 진행 중인 답이 이어지고, 지난 대화 다시 열기, 대화의 갈래, 모델 고르기, 이미지 첨부, 터미널을 쓸 수 있습니다. 설계는 [docs/DESIGN.md](docs/DESIGN.md)에 있습니다.

## 필요한 것

- **실행**: Node.js 22.19 이상과 Pi. 없으면 앱이 처음에 설치를 안내합니다.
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

### Windows

[pi-desktop-windows-amd64.exe](https://github.com/soulfactorx/pi-desktop-go/releases/latest/download/pi-desktop-windows-amd64.exe)를 받아 문서 폴더처럼 쓸 수 있는 곳에 두고 실행합니다. 설치 과정은 없습니다. 서명한 프로그램이 아니어서 처음에는 “Windows의 PC 보호” 창이 나올 수 있습니다. 그때는 **추가 정보**, **실행**을 누르세요. 새 버전은 앱이 스스로 받고, **업데이트**를 누르면 바뀝니다.

### macOS

[pi-desktop-macos.dmg](https://github.com/soulfactorx/pi-desktop-go/releases/latest/download/pi-desktop-macos.dmg)를 열어 **Pi Desktop**을 응용 프로그램 폴더로 끕니다. macOS 12 이상이고, Apple 칩과 Intel에서 모두 돕니다. Apple에 등록한 프로그램이 아니어서 처음에는 열리지 않습니다. 한 번 연 뒤 **시스템 설정 › 개인정보 보호 및 보안**에서 **그래도 열기**를 누르세요. 새 버전이 나오면 화면에서 알리고, 받아서 바꾸는 것은 직접 합니다.

### Linux

Ubuntu 24.04, Fedora 40, Arch(CachyOS)처럼 GTK 4.14 이상과 WebKitGTK 6.0이 있는 x86-64 리눅스에서 씁니다. Arch 계열은 `sudo pacman -S --needed gtk4 webkitgtk-6.0`, Ubuntu는 `sudo apt install libgtk-4-1 libwebkitgtk-6.0-4`로 갖춥니다.

```sh
curl -fL https://github.com/soulfactorx/pi-desktop-go/releases/latest/download/pi-desktop-linux-amd64.gz | gunzip > pi-desktop
chmod +x pi-desktop && ./pi-desktop -install
```

`~/.local/bin/pi-desktop`에 두고 메뉴에 넣습니다. 새 릴리스가 나오면 화면에 **업데이트**가 나오고, 누르면 바뀝니다.

### Android (Termux)

창 없이 데몬과 웹 화면만 켜는 `pi-desktop-server`를 씁니다. 같은 휴대폰의 브라우저로 봅니다.

Termux에서([GitHub나 F-Droid 판](https://github.com/termux/termux-app#installation)):

```sh
pkg upgrade && pkg install curl
curl -fL https://github.com/soulfactorx/pi-desktop-go/releases/latest/download/pi-desktop-server-android-arm64.gz | gunzip > $PREFIX/bin/pi-desktop-server
chmod 700 $PREFIX/bin/pi-desktop-server
pi-desktop-server
```

그 뒤로는 스스로 업데이트합니다. 기다리지 않으려면 목록 맨 아래의 **앱 0.1.…**을 누르세요. 바로 찾아서 받고 바꿉니다(Windows와 Linux의 창도 같습니다). 누르지 않아도 한 시간마다 새 릴리스를 찾아 받아 두고, 화면에서 **업데이트**를 누르거나 5분 넘게 보지 않으면 바뀝니다. 대화와 터미널은 끊기지 않습니다. 바로 앞 버전은 `pi-desktop-server.old`로 남습니다. 끄려면 `-no-update`로 켜세요.

처음에는 화면이 Node.js와 Pi 설치를 안내합니다. 그다음 **Pi 관리**의 로그인에서 구독 계정이나 API 키를 연결합니다.

작업이 끝나거나 Pi가 물으면 휴대폰 알림이 옵니다. 목록 아래의 "작업이 끝나면 알림 받기"를 한 번 누르면 켜집니다. 브라우저의 푸시 서비스(Chrome은 구글)를 거치므로 탭을 닫아도 오지만, 서버가 켜져 있고 인터넷에 붙어 있어야 합니다. 내용은 암호화해 보냅니다. [Termux:API 앱](https://github.com/termux/termux-api#installation)과 `pkg install termux-api`가 있으면 인터넷 없이 Termux의 알림으로 옵니다. 없어도 됩니다.

브라우저가 열리지 않으면 화면에 나온 주소를 여세요. 주소에 붙은 열쇠가 있어야 들어갈 수 있습니다. 휴대폰의 다른 앱도 `127.0.0.1`에 닿을 수 있기 때문입니다.

## 대화

- **Ctrl+K**나 목록 위의 **찾기**로 대화와 할 일을 모두 찾습니다. 대화 안에서는 **Ctrl+F**로 찾습니다.
- 답에서 글을 고르면 그 부분을 인용해 묻거나 복사합니다. 이미지는 누르면 크게 보입니다.
- 지난 대화의 **⋯**에서 이름을 바꾸고, 보관하고, 휴지통으로 옮깁니다. **보관**은 이 앱의 목록에서만 숨깁니다. **휴지통**의 대화는 비울 때까지 되살릴 수 있습니다.
- 터미널의 Pi가 열어 둔 대화에 이어 쓰면 알리고, 다시 읽을지 묻습니다.
- **⋯ › 다른 폴더에서 이어 가기**는 지금까지의 대화를 가지고 다른 폴더에서 새 대화를 엽니다. **터미널의 Pi로 이어 가기**는 여기서 닫고 Pi의 터미널 화면에서 같은 대화를 엽니다.
- **Alt+↑**, **Alt+↓**로 열린 대화를 오가고 **F2**로 이름을 바꿉니다. 목록의 너비는 경계를 끌어 바꾸고, 두 번 누르면 처음으로 돌아갑니다.
- 이미지, 동영상, 글 파일을 붙입니다. 모델은 동영상을 받지 않으므로 장면 6개를 이미지로 보냅니다.
- **설정 › 일반 › 다음 말 제안**을 켜면 답이 끝날 때 이어서 할 말을 짐작해 보입니다. 모델을 한 번 더 부르므로 처음에는 꺼져 있습니다.

## 설정

앱 전체에 적용되는 것은 목록 아래의 **설정**에 모여 있습니다.

- **일반**: 기기를 켜면 앱도 켜기, 다음 말 제안, 목록에 보일 작업 공간, 문제 알리기.
- **알림**: 켜고 끄기와 시험. 브라우저에서는 브라우저마다, Windows·macOS·Linux 앱과 Termux의 알림은 그 기기에서 켜고 끕니다. 앱의 창을 보지 않는 동안 온 알림이 있으면 트레이 아이콘에 빨간 점이 붙고, 창을 열어 보면 사라집니다.
- **화면 모양**: 밝기, 색, 글자 크기. 기기마다 따로 기억합니다.
- **다른 기기에서 접속**: 다른 기기의 브라우저에 앱을 엽니다.

Pi의 설정은 **Pi 관리**에, Agent와 Mate만의 것은 각각의 화면에 있습니다.

## Pi 관리

- **Pi**에서 다른 버전을 설치하고(npm으로 설치한 Pi만), 제거하고, 데이터를 파일 하나로 백업합니다. 백업은 `~/.pi-desktop-go/pi/backups`에 있고 로그인 정보도 들어 있습니다.
- **확장·스킬**에서 폴더를 고르면, 어디서나 쓰는 패키지의 것을 그 폴더에서만 켜고 끕니다. 다른 컴퓨터에서 복사한 것은 어디서 왔고 그 뒤 바뀌었는지 보입니다.

## 파일과 작업 폴더

- 목록 위의 **파일**에서 그 컴퓨터의 파일을 보고, 고치고, 올리고, 내려받고, 옮깁니다. 지운 파일은 되살릴 수 없습니다.
- 대화의 **⋯ › 작업 폴더**에서 git 상태와 변경, 대화가 다룬 파일, Pi가 읽는 지침을 봅니다.
- 위에 있는 폴더의 `.pi`에 든 스킬, 프롬프트, 확장도 아래 폴더의 대화에서 쓸 수 있습니다. 믿는다고 한 폴더의 것만 쓰고, **작업 폴더**에서 끌 수 있습니다. 홈 폴더 위로는 올라가지 않습니다.
- **Pi 관리 › 둘러보기**에서 GitHub 공개 저장소의 스킬과 프롬프트를 하나씩 가져옵니다. 본 커밋 그대로 받고, 나중에 업데이트를 확인합니다.
- **활동**에서 연결한 모든 컴퓨터의 열린 대화와, 이 앱으로 설치하고 지우고 설정한 기록을 봅니다. 기록은 이 기기의 `activity.jsonl`에만 있습니다.

## 확장 만들기

- 대화의 **⋯ › 확장 개발 모드**를 켜면 확장 파일을 저장할 때마다 그 대화가 다시 읽습니다. 작업 중이면 끝난 뒤에 읽습니다.
- **Pi 관리 › SDK 실험**에서 설치된 Pi의 SDK로 짧은 JavaScript를 돌려 봅니다.
- **Pi 관리 › 확장·스킬 › 내 패키지 만들기**로 만든 것을 `~/pi-packages`에 묶어 나눕니다.

## 다른 컴퓨터의 Pi 쓰기

목록 맨 위의 컴퓨터 단추에서 `user@주소`를 넣으면 SSH로 이어 그 컴퓨터(Linux, macOS, Android의 Termux)의 Pi와 터미널을 씁니다. 그곳에는 Node.js와 Pi만 있으면 됩니다. 필요한 데몬 프로그램은 앱이 처음 한 번 보냅니다(`~/.pi-desktop-go/pi/bin`). 연결이 끊겨도 작업은 그곳에서 이어지고, 다시 붙으면 빠진 내용 없이 보입니다. 로그인은 키로만 합니다. 키가 등록되지 않았으면 화면의 **이 기기의 키 등록**이 터미널에서 `ssh-copy-id`를 실행합니다. Termux에서는 먼저 `pkg install openssh`가 필요합니다. Windows에서는 WSL 배포판도 같은 목록에 나옵니다.

## 다른 기기의 브라우저에서 쓰기

목록 아래 **설정 › 다른 기기에서 접속**을 켜면 주소(`https://…:34119`)와 비밀번호가 나옵니다. 같은 Wi-Fi나 Tailscale 같은 VPN에 있는 기기의 브라우저에서 그 주소를 열고 비밀번호를 넣으면 같은 대화를 이어서 씁니다. 열린 대화를 볼 수만 있는 보기 전용 비밀번호도 만들 수 있습니다.

- 암호화한 연결만 받습니다. 인증서는 앱이 직접 만든 것이라 처음에 브라우저가 경고합니다. 켜는 화면에 나오는 지문과 비교할 수 있습니다.
- 비밀번호는 앱이 만들고, 한 번만 보입니다. 새로 만들면 전의 비밀번호로 들어온 기기는 로그아웃됩니다. 로그인은 30일 갑니다.
- 직접 만든 인증서로는 브라우저가 푸시를 허락하지 않아, 다른 기기의 브라우저에는 알림이 가지 않습니다.
- 비밀번호로 들어온 사람은 이 기기에서 프로그램을 실행할 수 있습니다. 공유기에서 인터넷 쪽으로 포트를 열지 말고 VPN을 쓰세요.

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

## 다른 컴퓨터에서 이어 하기

대화 메뉴의 **다른 컴퓨터로 옮기기**는 대화와 작업 폴더를 파일 하나(`.pisession`)로 만듭니다. git 저장소면 올리지 않은 커밋, 커밋하지 않은 변경, 새 파일이 들어갑니다. 받는 곳의 목록에서 **지난 대화** 옆의 **옮겨 온 대화 열기** 단추로 풉니다. pi-desktop이 만든 파일도 열고, 여기서 만든 것도 pi-desktop에서 열립니다. 비밀번호를 걸면 암호화합니다. 로그인 정보, `.env`, 키 파일은 담지 않습니다. 아는 사람이 보낸 파일만 여세요.

## Agent

Agent 작업 공간의 대화, 지식, 스킬, MCP 서버, 예약은 Pi의 것과 따로 있고, 로그인과 모델은 함께 씁니다. **Agent 관리**에서 봅니다.

- 쓰기, 명령 실행, 웹 요청은 먼저 묻습니다. "항상 허용"한 것은 **승인**에서 지울 수 있습니다.
- 예약은 대화에서 "매일 9시에 …해 줘"처럼 부탁합니다. 앱을 닫아도 돌고, 끝나면 알림이 옵니다. 물어볼 사람이 없으므로 읽고 정리하는 일만 합니다. **설정 › 일반 › 기기를 켜면 앱도 켜기**를 켜 두면 기기를 다시 켠 뒤에도 돕니다. Termux에서는 [Termux:Boot](https://github.com/termux/termux-boot) 앱도 있어야 합니다.
- **가져오기**는 예전 pi-desktop의 Agent 데이터(`~/.pi-desktop-agent`)를 복사해 옵니다. 원래 것은 그대로 남고, 예약은 꺼진 채로 옵니다.

## Mate

목록 위에서 **Mate**를 고릅니다. 임무, 인박스, 대화는 `~/.pi-desktop-go/mate`에 있고, 로그인과 모델은 Pi와 함께 씁니다.

- **임무**는 보고, 제안, 고치기 가운데 하나입니다. 보고와 제안은 읽기만 합니다. 고치기는 저장소를 따로 꺼낸 작업 공간에서 하고, **인박스**에서 적용을 눌러야 내 폴더에 들어옵니다. 허용하지 않은 명령은 막고 대화에서 묻습니다.
- 앱을 닫아도 돕니다. 기기를 다시 켠 뒤에도 돌게 하려면 목록 아래 **설정 › 일반 › 기기를 켜면 앱도 켜기**를 켜세요.
- **관찰**은 처음에 모두 꺼져 있습니다.
- **휴대폰**에서 텔레그램 봇을 연결합니다. 봇 토큰은 암호화하지 않고, 나만 읽을 수 있는 파일(`pi/telegram.json`)에 둡니다.
- **비상 정지**는 앱과 텔레그램에서 하고, 풀기는 앱에서만 합니다.
- 실행기는 pi-desktop의 것(`agentkit/runner`)을 그대로 쓰고, 데몬이 Pi의 Node로 돌립니다. 기록은 `~/.pi-desktop-go/mate`에 있습니다.
- **가져오기**는 예전 pi-desktop의 Mate 데이터(`~/.pi-desktop-mate`)를 복사해 옵니다. 원래 것은 그대로 남고, 임무는 꺼진 채로 옵니다. 예전 앱의 임무를 끈 뒤에 켜세요. 둘 다 켜면 같은 임무를 두 번 합니다.

## 문제 알리기

**설정 › 일반 › 문제 알리기**에 적으면 GitHub 이슈로 올릴 글을 만들어 보여 줍니다. 버전과 화면의 최근 오류가 함께 들어가고, 키·메일·IP 주소로 보이는 것과 사용자 이름은 가립니다. 이슈는 누구나 볼 수 있으니 읽어 보고 고치세요. **GitHub에서 열기**를 누르기 전에는 아무 데도 보내지 않고, 올리는 것은 거기서 직접 합니다.

대화 메뉴의 **Pi가 보낸 것**은 Pi의 이벤트를 온 그대로 보입니다. 데스크톱 창에서는 거기서 웹 화면 검사 도구도 엽니다.

## 릴리스

`main`에 들어간 것은 CI의 화면 시험과 Termux 시험을 통과하면 저절로 `0.1.<실행 번호>`로 릴리스됩니다. 켜져 있는 서버들이 이것을 받아 갑니다. 데몬 프로그램은 코드가 바뀔 때만 달라집니다. 달라지면 사용자가 켜 둔 대화를 다시 시작해야 합니다.

## 데이터

`~/.pi-desktop-go/pi`에 둡니다(`PI_DESKTOP_GO_HOME`으로 바꿀 수 있음). Agent의 것은 옆의 `~/.pi-desktop-go/agent`에, Mate의 것은 `~/.pi-desktop-go/mate`에 있습니다. Pi의 설정과 대화 파일은 `~/.pi/agent`에 그대로 있어 Pi CLI, pi-desktop과 함께 씁니다. 문제가 생기면 `run/agentd.log`를 보세요.

## 라이선스

MIT. 채팅 상태 코드, 아이콘, Agent 확장과 Mate(`agentkit`)는 pi-desktop(MIT)에서 가져왔습니다.
