# 구조

```
창 (React, WebView) ── Wails 호출·스트림 ─┐
                                        ├─ internal/app.App ── internal/hosts ── pi-desktop-host connect
브라우저 (React) ───── HTTP·SSE ─────────┘                                              │ 소켓·파이프
                                                                    pi-desktop-host daemon ── pi --mode rpc
```

| 폴더 | 하는 일 |
| --- | --- |
| `main.go` | 창, 트레이, 한 번만 실행 |
| `internal/app` | 화면이 부를 수 있는 전부. 공개 메서드는 모두 화면에서 부를 수 있으므로 조심해서 늘린다 |
| `internal/hosts` | 호스트마다 연결 하나, 끊기면 다시 잇기, 창들이 나눠 보는 이벤트 사본 |
| `internal/hostd` | 데몬. Pi를 찾아 띄우고 이벤트를 저널에 남긴다. cgo 없이 빌드된다 |
| `internal/hostbin` | 앱 안에 넣은 데몬 프로그램 |
| `internal/remote` | SSH와 WSL. 그곳에 맞는 데몬 프로그램을 보내고, `ssh`나 `wsl.exe`의 표준 입출력으로 잇는다. 포트를 열지 않고 비밀번호를 다루지 않는다 |
| `internal/protocol` | 앱과 데몬 사이의 JSON-RPC |
| `internal/push` | 브라우저로 보내는 알림(웹 푸시). 키와 구독은 데이터 폴더의 `push.json` |
| `internal/update` | 서버가 GitHub의 새 릴리스를 받아 스스로 바뀌는 일 |
| `internal/webserver` | 브라우저용 HTTP, 열쇠, 창의 요청 검사 |
| `cmd/pi-desktop-server` | 창 없는 앱. 이 기기의 브라우저에서만 쓴다 (Termux) |
| `frontend/src/bridge.ts` | 화면에서 프로그램으로 가는 유일한 길 |

## 지키는 것

1. **대화는 데몬의 것이다.** 앱은 언제든 끄고 켤 수 있다. 데몬은 앱도 실행 중인 Pi도 없으면 30분 뒤 스스로 끝난다. 앱을 업데이트해도, 실행 중인 대화가 있는 예전 데몬은 내리지 않는다.
2. **이벤트를 버리지 않는다.** 이벤트에는 순번이 있고, 다시 붙으면 마지막 순번 뒤부터 받는다. 너무 뒤처지면 `session.snapshot`(Pi의 확정된 대화와 그 시점의 순번)에서 다시 시작한다.
3. **pi-desktop의 메서드 이름과 모양을 쓴다.** 그래서 pi-desktop의 데몬 테스트를 그대로 돌릴 수 있다. 새로 더한 것은 `session.snapshot`과 `terminal.*`(pi-desktop은 터미널을 앱이 띄운다)이고, 저널에 `pi_desktop_replaced`(대화가 다른 파일이나 갈래로 바뀜, 스냅샷부터 다시)를 남긴다.
4. **대화 내용을 믿지 않는다.** 모델이 쓴 HTML은 글자로만, 그림은 링크로만 보인다. CSP가 밖으로 나가는 요청을 막고, 창에서 Go를 부르는 `/wails/runtime`은 Wails 런타임의 요청만 받는다.
5. **한 대화에는 한 앱만 쓴다.** 다른 앱은 보기만 하다가 제어를 가져온다. 한 앱의 창들은 함께 쓴다.
6. **Pi의 파일은 읽기만 한다.** 지난 대화 목록은 Pi의 대화 파일을 직접 읽어 만든다(Node 없이, Pi SDK와 같은 규칙). 이름 바꾸기나 갈래 옮기기는 Pi에 시킨다. 쓰는 것은 신뢰 결정(`trust.json`) 하나이고, Pi와 같은 잠금을 쓴다.
7. **Pi RPC에 없는 일은 작은 확장이 한다.** 데몬이 Pi를 띄울 때 `internal/hostd/pi-extension.ts`를 `-e`로 넣는다. 갈래 옮기기, 설정과 모델 다시 읽기가 여기 있다.
8. **터미널도 데몬의 것이다.** 화면은 출력을 어디까지 읽었는지 말하고 그 뒤를 받는다(`terminal.read`는 새 출력이 올 때까지 기다린다). 그래서 새로 고쳐도 이어진다.

## 단계

- **M0**: 데몬, 창, 채팅, 확장의 질문, CI
- **M1 채팅**: 지난 대화, 갈래, 모델과 생각 수준, 사용량, 이미지·파일·명령 넣기, 프로젝트 신뢰, 터미널, 알림
- **M2 호스트와 웹 (지금)**: SSH(됨), WSL(Windows에서 확인 전), 다른 기기의 브라우저에서 접속
- **M3 Pi 관리**: 설치, 로그인, 모델, 설정, 리소스, Marketplace
- **M4 Agent**, **M5 Mate**, **M6 마무리**(업데이트, 데이터 가져오기)

## 아직 확인하지 못한 것

Windows와 macOS에서는 CI가 빌드와 Go 테스트만 한다. 직접 볼 것: 창에서 한글 입력, 앱을 끝낸 뒤 데몬이 남는지(Windows), 트레이로 숨기고 다시 열기.
