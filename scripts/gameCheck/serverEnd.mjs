/** 止める命令のあと、終わらないサーバーを待つ時間 */
const WAIT_MS = 90_000

/** サーバーが終わるのを待つ。Mod によっては、ワールドを保存したあともプログラムが残る。そのときは、時間を決めて終わらせる */
export async function serverEnd(child, exited, wait = WAIT_MS) {
  const timer = setTimeout(() => child.kill('SIGKILL'), wait)
  try {
    return await exited
  } finally {
    clearTimeout(timer)
  }
}
