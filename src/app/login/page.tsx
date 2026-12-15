import { LoginForm } from "@/components/LoginForm";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import Image from 'next/image';
import Link from 'next/link';

export default function LoginPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <Card className="w-full max-w-sm shadow-lg">
        <CardHeader className="text-center">
          <div className="mx-auto bg-card rounded-full p-2 w-fit mb-2 shadow-sm border">
            <Image src="/logoPelajar.png" alt="Logo PELAJAR" width={64} height={64} className="h-16 w-16 object-contain" />
          </div>
          <CardTitle className="text-2xl font-headline">PELAJAR</CardTitle>
          <CardDescription>Masuk untuk melaporkan dan melihat kondisi jalan</CardDescription>
        </CardHeader>
        <CardContent>
          <LoginForm />
        </CardContent>
      </Card>
      <p className="text-center text-sm text-muted-foreground mt-4">
        Belum punya akun?{' '}
        <Link href="/register" className="font-semibold text-primary hover:underline">
          Buat akun
        </Link>
      </p>
      <p className="text-center text-xs text-muted-foreground mt-2">
        (Admin default: <strong>admin/admin</strong>)
      </p>
    </main>
  );
}
