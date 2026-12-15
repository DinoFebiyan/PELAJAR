import { RegisterForm } from "@/components/RegisterForm";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import Image from 'next/image';
import Link from 'next/link';

export default function RegisterPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <Card className="w-full max-w-sm shadow-lg">
        <CardHeader className="text-center">
           <div className="mx-auto bg-card rounded-full p-2 w-fit mb-2 shadow-sm border">
            <Image src="/logoPelajar.png" alt="Logo PELAJAR" width={64} height={64} className="h-16 w-16 object-contain" />
          </div>
          <CardTitle className="text-2xl font-headline">Buat Akun</CardTitle>
          <CardDescription>Masukkan detail Anda untuk memulai.</CardDescription>
        </CardHeader>
        <CardContent>
          <RegisterForm />
        </CardContent>
      </Card>
      <p className="text-center text-sm text-muted-foreground mt-4">
        Sudah punya akun?{' '}
        <Link href="/login" className="font-semibold text-primary hover:underline">
          Masuk
        </Link>
      </p>
    </main>
  );
}
