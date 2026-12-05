import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';

const textRules = [Validators.required, Validators.pattern(/\S/), Validators.maxLength(160)];
const documentRules = [Validators.pattern(/^(?:\d{11}|\d{14}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})$/)];

@Component({
  selector: 'app-rental-receipt',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './rental-receipt.html',
  styleUrl: './rental-receipt.scss',
})
export class RentalReceipt {
  private readonly fb = inject(FormBuilder);
  readonly disabled = input(false);
  protected readonly generating = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly form = this.fb.nonNullable.group({
    tenant: ['', textRules], tenantDocument: ['', documentRules],
    receiver: ['Keila Aparecida Teixeira Chaves Esteves', textRules], receiverDocument: ['29385898833', documentRules],
    showDocuments: [true],
    address: ['Rua Francisco Serafim, nº 569', textRules],
    city: ['', textRules],
    amount: [350, [Validators.required, Validators.min(0.01), Validators.max(99999999.99), Validators.pattern(/^\d+(\.\d{1,2})?$/)]],
    rentalDate: ['', Validators.required], rentalTime: ['', [Validators.required, Validators.pattern(/^([01]\d|2[0-3]):[0-5]\d$/)]],
    paymentDate: ['', Validators.required], paymentMethod: ['', textRules],
    paymentType: ['Pagamento integral', Validators.required],
  });
  protected readonly values = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  protected readonly fields = [
    { key: 'tenant', label: 'Nome de quem alugou', type: 'text' },
    { key: 'tenantDocument', label: 'CPF/CNPJ de quem alugou', type: 'text' },
    { key: 'receiver', label: 'Nome de quem recebeu', type: 'text' },
    { key: 'receiverDocument', label: 'CPF/CNPJ de quem recebeu', type: 'text' },
    { key: 'address', label: 'Endereço do salão', type: 'text' },
    { key: 'city', label: 'Cidade/UF de emissão', type: 'text' },
    { key: 'amount', label: 'Valor pago (R$)', type: 'number' },
    { key: 'rentalDate', label: 'Data da locação', type: 'date' },
    { key: 'rentalTime', label: 'Horário da locação', type: 'time' },
    { key: 'paymentDate', label: 'Data do pagamento', type: 'date' },
    { key: 'paymentMethod', label: 'Forma de pagamento', type: 'text' },
  ] as const;

  constructor() {
    this.form.controls.showDocuments.valueChanges.pipe(takeUntilDestroyed()).subscribe(show => {
      for (const control of [this.form.controls.tenantDocument, this.form.controls.receiverDocument]) {
        if (show) control.enable();
        else control.disable();
      }
    });
  }

  protected receiptText(): string {
    this.values();
    const v = this.form.getRawValue();
    const amount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v.amount);
    const date = (value: string) => value ? value.split('-').reverse().join('/') : '[data]';
    const document = (value: string) => v.showDocuments && value.trim() ? `, CPF/CNPJ nº ${value.trim()}` : '';
    const settlement = v.paymentType === 'Pagamento integral'
      ? 'Declaro recebido o valor acima, dando quitação integral do aluguel referente à data e ao horário informados.'
      : 'Declaro recebido o valor acima, dando quitação exclusivamente deste valor, sem declarar quitado o saldo restante do aluguel.';
    return `Eu, ${v.receiver.trim() || '[nome de quem recebeu]'}${document(v.receiverDocument)}, recebi de ${v.tenant.trim() || '[nome de quem alugou]'}${document(v.tenantDocument)}, a importância de ${amount}, referente a ${v.paymentType.toLowerCase()} do aluguel do salão localizado na ${v.address.trim()}, para utilização no dia ${date(v.rentalDate)}, às ${v.rentalTime || '[horário]'}.\n\nO pagamento foi realizado em ${date(v.paymentDate)}, por meio de ${v.paymentMethod.trim() || '[forma de pagamento]'}.\n\n${settlement}\n\n${v.city.trim() || '[cidade/UF]'}, ${date(v.paymentDate)}.`;
  }

  protected async download(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.disabled() || this.generating()) return;
    this.generating.set(true); this.error.set(''); this.notice.set('');
    const text = this.receiptText();
    const date = this.form.controls.rentalDate.value;
    try {
      const { jsPDF } = await import('jspdf');
      const pdf = new jsPDF();
      pdf.setFont('helvetica', 'bold'); pdf.setFontSize(16);
      pdf.text('RECIBO DE ALUGUEL DE SALÃO', 105, 25, { align: 'center' });
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(12);
      const lines: string[] = pdf.splitTextToSize(text, 170);
      let y = 45;
      for (const line of lines) {
        if (y > 275) { pdf.addPage(); y = 25; }
        pdf.text(line, 20, y); y += 6;
      }
      pdf.save(`recibo-aluguel-${date}.pdf`);
      this.notice.set('PDF gerado para download.');
    } catch {
      this.error.set('Não foi possível gerar o PDF. Tente novamente.');
    } finally { this.generating.set(false); }
  }
}
