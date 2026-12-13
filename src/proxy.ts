import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/config";

/**
 * Roda antes de cada página: renova a sessão do Supabase e manda para /login
 * quem não estiver logado.
 */
export async function proxy(request: NextRequest) {
  // Sem Supabase configurado ainda: deixa passar (o painel mostra um aviso).
  if (!supabaseUrl || !supabaseAnonKey) return NextResponse.next();

  let response = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const naLogin = request.nextUrl.pathname.startsWith("/login");
  // páginas legais abertas (a Meta confere a política de privacidade sem login)
  const publica = /^\/(privacidade|termos|exclusao-de-dados)(\/|$)/.test(request.nextUrl.pathname);
  if (publica) return response;

  if (!user && !naLogin) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (user && naLogin) {
    return NextResponse.redirect(new URL("/", request.url));
  }

  return response;
}

export const config = {
  // Ignora arquivos estáticos, imagens e mídias públicas dos funis (o WhatsApp precisa baixar sem login)
  matcher: ["/((?!_next/static|_next/image|favicon.ico|sw\\.js|suno-auto\\.user\\.js|manifest\\.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff2?|mp3|ogg|opus|m4a|wav|mp4|pdf)$).*)"],
};
