// Made by pi-desktop-go, which gives it to the Pi it starts (pi -e). Changes
// made here are lost: the app writes it again.
//
// Pi's RPC has no command to go to another place in the conversation's tree,
// but a command of an extension can. /desktop:tree {"target": "<entry id>",
// "summarize": true} does what /tree does in the terminal.
export default function (pi: any) {
  pi.registerCommand("desktop:tree", {
    description: "Pi Desktop: 대화의 다른 위치로 옮깁니다",
    handler: async (args: string, ctx: any) => {
      if (!ctx.isIdle()) {
        ctx.ui.notify("작업 중에는 옮길 수 없습니다. 끝난 뒤 다시 하세요", "warning");
        return;
      }
      const input = JSON.parse(args);
      const result = await ctx.navigateTree(String(input.target), { summarize: input.summarize === true });
      if (result?.cancelled || result?.aborted) ctx.ui.notify("옮기지 않았습니다", "warning");
    },
  });
}
