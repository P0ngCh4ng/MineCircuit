// Minecraft のブロックの全部の状態の当たり判定を、ゲームのクラスを呼んで書き出す（docs/create-verification.md「当たり判定を全部の状態で比べる」）。
// Minecraft のコードは含まない。使う人が用意したサーバーの jar を -cp で渡し、名前で探して呼ぶ。
//
//   java -cp <サーバーの jar とライブラリ> scripts/gameCheck/Collision.java <1.18.2 か 1.21.1> <書き出す .txt>
//
// 1行に1つの状態。先頭の数は、0 当たり判定なし、1 あり、2 1ブロック全部の形。
// 1.18.2 の jar は Fabric が作る server-intermediary.jar、1.21.1 は NeoForge が作る server-…-srg.jar。クラスと関数の名前が違う
import java.lang.reflect.*;
import java.util.*;

public class Collision {
  static Method find(Class<?> c, String name, int params) {
    for (Class<?> k = c; k != null; k = k.getSuperclass())
      for (Method m : k.getDeclaredMethods()) {
        if (!m.getName().equals(name) || m.getParameterCount() != params) continue;
        m.setAccessible(true);
        return m;
      }
    throw new IllegalStateException(c + "." + name);
  }

  static Object field(String cls, String name) throws Exception {
    Field f = Class.forName(cls).getDeclaredField(name);
    f.setAccessible(true);
    return f.get(null);
  }

  public static void main(String[] a) throws Exception {
    boolean old = a[0].equals("1.18.2");
    if (old) { find(Class.forName("net.minecraft.class_155"), "method_36208", 0).invoke(null); find(Class.forName("net.minecraft.class_2966"), "method_12851", 0).invoke(null); }
    else { find(Class.forName("net.minecraft.SharedConstants"), "tryDetectVersion", 0).invoke(null); find(Class.forName("net.minecraft.server.Bootstrap"), "bootStrap", 0).invoke(null); }
    Iterable<?> blocks = (Iterable<?>) (old ? field("net.minecraft.class_2378", "field_11146") : field("net.minecraft.core.registries.BuiltInRegistries", "BLOCK"));
    Object level = old ? field("net.minecraft.class_2682", "field_12294") : field("net.minecraft.world.level.EmptyBlockGetter", "INSTANCE");
    Object zero = old ? field("net.minecraft.class_2338", "field_10980") : field("net.minecraft.core.BlockPos", "ZERO");
    java.io.PrintStream out = new java.io.PrintStream(new java.io.FileOutputStream(a[1]));
    int n = 0;
    for (Object b : blocks) {
      Object def = find(b.getClass(), old ? "method_9595" : "getStateDefinition", 0).invoke(b);
      for (Object s : (Collection<?>) find(def.getClass(), old ? "method_11662" : "getPossibleStates", 0).invoke(def)) {
        Object shape = find(s.getClass(), old ? "method_26220" : "getCollisionShape", 2).invoke(s, level, zero);
        boolean empty = (Boolean) find(shape.getClass(), old ? "method_1110" : "isEmpty", 0).invoke(shape);
        boolean full = (Boolean) find(s.getClass(), old ? "method_26234" : "isCollisionShapeFullBlock", 2).invoke(s, level, zero);
        out.println((empty ? "0 " : full ? "2 " : "1 ") + s);
        n++;
      }
    }
    out.close();
    System.out.println(n + " states");
    System.exit(0);
  }
}
