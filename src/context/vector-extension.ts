import { existsSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import vectorExtensionSource from "sqlite-vec-linux-x64/vec0.so" with { type: "file" };

const SQLITE_VEC_VERSION = "0.1.9";
const SUPPORTED_PLATFORM = "linux";
const SUPPORTED_ARCH = "x64";

function assertSupportedPlatform(): void {
  if (process.platform === SUPPORTED_PLATFORM && process.arch === SUPPORTED_ARCH) return;
  throw new Error(
    `Extensão vetorial indisponível em ${process.platform}/${process.arch}; esperado ${SUPPORTED_PLATFORM}/${SUPPORTED_ARCH} (única plataforma empacotada hoje)`,
  );
}

/**
 * O dlopen do SQLite não lê arquivo embutido no executável compilado, então a
 * `vec0.so` é copiada uma vez para o disco. Copia em arquivo temporário e
 * renomeia: dois processos nunca carregam uma cópia pela metade.
 */
export async function ensureVectorExtension(runtimeDir: string): Promise<string> {
  assertSupportedPlatform();
  const directory = join(runtimeDir, `sqlite-vec-${SQLITE_VEC_VERSION}`);
  const target = join(directory, "vec0.so");
  if (existsSync(target)) return target;
  mkdirSync(directory, { recursive: true });
  const temporary = `${target}.${process.pid}.tmp`;
  // Bun.file lê o caminho virtual do executável; fs.copyFile não enxerga o /$bunfs.
  await Bun.write(temporary, Bun.file(vectorExtensionSource));
  renameSync(temporary, target);
  return target;
}
