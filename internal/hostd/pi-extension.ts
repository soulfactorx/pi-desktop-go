// Made by pi-desktop-go, which gives it to the Pi it starts (pi -e). Changes
// made here are lost: the app writes it again.
//
// What Pi's RPC has no command for, but a command of an extension can do:
// - /desktop:tree {"target": "<entry id>", "summarize": true} goes to another
//   place in the conversation's tree, as /tree does in the terminal.
// - /desktop:reload loads settings, extensions, skills and prompts again, as
//   /reload does.
// - /desktop:models reads the sign-ins and models.json again.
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
  pi.registerCommand("desktop:reload", {
    description: "Pi Desktop: 설정·확장·스킬·프롬프트를 다시 읽습니다",
    handler: async (_args: string, ctx: any) => {
      if (ctx.isIdle()) await ctx.reload();
      else ctx.ui.notify("작업 중에는 다시 읽을 수 없습니다. 끝난 뒤 다시 하세요", "warning");
    },
  });
  pi.registerCommand("desktop:models", {
    description: "Pi Desktop: 로그인과 모델 목록을 다시 읽습니다",
    handler: async (_args: string, ctx: any) => {
      await ctx.modelRegistry.refresh({ allowNetwork: false });
    },
  });
}
