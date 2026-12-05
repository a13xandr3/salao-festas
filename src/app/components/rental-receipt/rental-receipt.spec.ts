import { TestBed } from '@angular/core/testing';
import { RentalReceipt } from './rental-receipt';

const save = jest.fn();
jest.mock('jspdf', () => ({ jsPDF: jest.fn().mockImplementation(() => ({
  setFont: jest.fn(), setFontSize: jest.fn(), text: jest.fn(),
  splitTextToSize: (text: string) => text.split('\n'), addPage: jest.fn(), save,
})) }));

class ReceiptHarness extends RentalReceipt {
  get data() { return this.form; }
  generate() { return this.download(); }
  text() { return this.receiptText(); }
}

describe('RentalReceipt', () => {
  let receipt: ReceiptHarness;
  beforeEach(() => {
    TestBed.configureTestingModule({});
    receipt = TestBed.runInInjectionContext(() => new ReceiptHarness());
    save.mockClear();
  });
  function fill() {
    receipt.data.patchValue({ tenant: 'Locatário', tenantDocument: '123.456.789-00',
      city: 'São Paulo/SP',
      rentalDate: '2026-12-05', rentalTime: '18:58', paymentDate: '2026-12-05', paymentMethod: 'Pix' });
  }
  it('bloqueia a geração com campos incompletos, documento malformado ou valor inválido', async () => {
    await receipt.generate();
    expect(save).not.toHaveBeenCalled();
    fill(); receipt.data.patchValue({ tenantDocument: '123', amount: 0 });
    await receipt.generate();
    expect(save).not.toHaveBeenCalled();
  });
  it('gera PDF com o formulário válido', async () => {
    fill();
    await receipt.generate();
    expect(save).toHaveBeenCalledWith('recibo-aluguel-2026-12-05.pdf');
    expect(receipt.text()).toContain('R$');
    expect(receipt.text()).toContain('quitação integral');
  });
  it('permite gerar o PDF sem CPF/CNPJ', async () => {
    fill(); receipt.data.patchValue({ tenantDocument: '', receiverDocument: '' });
    await receipt.generate();
    expect(save).toHaveBeenCalled();
    expect(receipt.text()).not.toContain('CPF/CNPJ');
  });
  it('omite os documentos quando a caixa está desmarcada e restaura a validação ao marcar', async () => {
    fill(); receipt.data.patchValue({ tenantDocument: '123', showDocuments: false });
    await receipt.generate();
    expect(save).toHaveBeenCalled();
    expect(receipt.text()).not.toContain('29385898833');
    expect(receipt.text()).not.toContain('CPF/CNPJ');
    receipt.data.controls.showDocuments.setValue(true);
    expect(receipt.data.controls.tenantDocument.invalid).toBe(true);
  });
  it('inclui Keila no corpo do recibo, sem bloco de assinatura', () => {
    fill();
    expect(receipt.text()).toContain('Eu, Keila Aparecida Teixeira Chaves Esteves, CPF/CNPJ nº 29385898833, recebi de');
    expect(receipt.text()).not.toContain('Assinatura');
    expect(receipt.text()).not.toContain('_____');
  });
  it('limita a quitação ao valor recebido para sinal e parcela', () => {
    fill();
    for (const paymentType of ['Sinal', 'Parcela']) {
      receipt.data.patchValue({ paymentType });
      expect(receipt.text()).toContain('sem declarar quitado o saldo restante');
      expect(receipt.text()).not.toContain('quitação integral');
    }
  });
});
