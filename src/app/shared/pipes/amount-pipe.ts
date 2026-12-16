import { Pipe, PipeTransform } from "@angular/core";
import { currencyDigits } from "../../core/models/currency";

@Pipe({
  name: "amount",
  standalone: true,
})
export class AmountPipe implements PipeTransform {
  transform(amountInCents: number | null | undefined, currencyCode = "EUR"): number | null {
    if (amountInCents == null) {
      return null;
    }

    const digits = currencyDigits(currencyCode);
    return digits === null ? null : amountInCents / 10 ** digits;
  }

  convert(amount: number): number | null {
    return this.transform(amount);
  }
}
