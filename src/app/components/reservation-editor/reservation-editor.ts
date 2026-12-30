import { ChangeDetectionStrategy, Component, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { DateTime } from 'luxon';
import { AdminData } from '../../services/admin-data';
import { ReservationInput } from '../../services/booking.models';
import { financeError } from '../../services/finance-utils';

interface EditableReservation extends ReservationInput {
  id: string;
  status: string;
  notificationProvider: string;
  startTime?: string;
  periodLocked?: boolean;
}

/** Diálogo administrativo comum ao Financeiro e à lista de pré-reservas. */
@Component({
  selector: 'app-reservation-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule],
  templateUrl: './reservation-editor.html',
  styleUrl: './reservation-editor.scss',
})
export class ReservationEditor {
  private readonly api = inject(AdminData);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly writing = output<boolean>();
  readonly saved = output<{ startDate: string; deleted: boolean }>();
  protected readonly current = signal<EditableReservation | null>(null);
  protected readonly deleting = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly today = DateTime.now().setZone('America/Sao_Paulo').toISODate()!;
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.pattern(/\S/), Validators.minLength(2), Validators.maxLength(120)]],
    phone: ['', [Validators.required, Validators.pattern(/^(?=(?:\D*\d){10,15}\D*$)[+()\d\s.-]+$/), Validators.maxLength(30)]],
    email: ['', [Validators.email, Validators.maxLength(254)]],
    startDate: ['', Validators.required],
    endDate: ['', Validators.required],
  });

  open(row: EditableReservation | null = null, deleting = false): void {
    if (this.saving() || (deleting && !row)) return;
    this.current.set(row);
    this.deleting.set(deleting);
    this.error.set('');
    const email = this.form.controls.email;
    if (row && row.notificationProvider !== 'manual') email.addValidators(Validators.required);
    else email.removeValidators(Validators.required);
    this.form.reset(row ? {
      name: row.name, phone: row.phone, email: row.email,
      startDate: row.startDate, endDate: row.endDate,
    } : {});
    this.dialog().nativeElement.showModal();
  }

  protected close(): void {
    if (!this.saving()) this.dialog().nativeElement.close();
  }

  protected syncEnd(): void {
    const { startDate, endDate } = this.form.controls;
    if ((!this.current() && !endDate.dirty) || endDate.value < startDate.value) endDate.setValue(startDate.value);
  }

  protected async submit(): Promise<void> {
    if (this.saving()) return;
    const row = this.current();
    const deleted = this.deleting();
    if (deleted && !row) return;
    const input = this.form.getRawValue();
    this.error.set('');
    if (!deleted) {
      this.form.markAllAsTouched();
      if (this.form.invalid || input.name.trim().length < 2) {
        this.error.set('Confira o nome, o telefone com DDD, o e-mail e as datas.');
        return;
      }
      if (input.endDate < input.startDate) {
        this.error.set('A última diária não pode ser anterior à primeira.');
        return;
      }
    }
    this.saving.set(true);
    this.writing.emit(true);
    try {
      if (deleted && row) {
        await this.api.finance('delete_reservation', { p_id: row.id });
      } else {
        await this.api.finance('save_reservation', { p_input: input, p_id: row?.id ?? null });
      }
    } catch (error) {
      this.error.set(financeError(error));
      return;
    } finally {
      this.saving.set(false);
      this.writing.emit(false);
    }
    this.close();
    this.saved.emit({ startDate: input.startDate, deleted });
  }
}
