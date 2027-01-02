# BooksCI

**A spell-check for accounting files.** Add it to a repository and every pull request that changes a journal, invoice list or bank statement gets checked. Mistakes are marked on the exact line, before anyone merges them.

[![A pull request on GitHub. BooksCI marks line 4 of bank.csv: the balance should be 3,57,840.00 but the file says 3,58,740.00.](./preview.png)](https://github.com/hemantlabs/BooksCI/pull/1/files)

**[See it catch six mistakes in a real pull request](https://github.com/hemantlabs/BooksCI/pull/1/files)**

```text
purchases.csv:3   Taxable 33,800.00 plus tax 6,084.00 is 39,884.00, but the total says 39,848.00.
                  The gap divides by 9, which often means two digits are swapped.
purchases.csv:5   SP-0208 from Saffron Print is already on line 3, written as SP/208.
journal.csv:6     Entry JV-102 does not balance. Debits are 14,610.00 and credits are 14,160.00, a gap of 450.00.
bank.csv:4        The balance should be 3,57,840.00 but the file says 3,58,740.00, a gap of 900.00.
```

## Add it to your repository

Save this as `.github/workflows/books.yml`:

```yaml
name: Books
on: [pull_request]
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: hemantlabs/BooksCI@v1
```

That is the whole setup. It finds CSV files by itself, works out what each one is from the column names and leaves other CSV files alone. It has no packages, needs no secrets and sends nothing anywhere.

<details><summary>Settings</summary>

```yaml
      - uses: hemantlabs/BooksCI@v1
        with:
          files: |
            books/**/*.csv
            !books/archive/**
          from: 2026-04-01          # dates outside the period are errors
          to: 2027-03-31
          date-order: day-first     # or month-first, for 03/04/2026
          round-off: 1              # largest rounding difference to accept
          ignore: gstin             # rules to switch off, separated by commas
          fail: true                # false marks problems without failing the check
```

The outputs `errors` and `warnings` hold the counts.

</details>

## What it checks

| File | Columns it looks for | Checks |
| --- | --- | --- |
| **Journal** | Debit, Credit and a voucher number or account. Or account, Amount and Dr/Cr | Every entry balances. No line has both a debit and a credit, or neither. |
| **Invoice list** | Invoice number, Total | Taxable plus tax is the total. Tax follows from the rate. No invoice appears twice, even when `SP/208` is typed as `SP-0208`. GSTIN check characters are right. |
| **Bank statement** | Withdrawal, Deposit, Balance. Or Amount and Balance, with Dr/Cr, a debit or credit type, or a minus sign | Each balance follows from the line before, oldest first or newest first. |
| **All three** | | Dates exist and fall in the period. Amounts are readable. No `#REF!` errors. No long number turned into `1.23E+15` by a spreadsheet. No shifted columns. A total row matches the lines above it. |

Common variations of the column names work, such as `Bill No`, `Supplier`, `Dr` or `Withdrawal Amount (INR)`.

## Files as they are exported

You should not have to clean a file before checking it. These are read as they come:

- **Bank exports** with the account holder above the table and a summary below it. Balances such as `900.00 Cr` and `100.00 Dr`, and a time next to the date.
- **One amount column** with `Dr` or `Cr` in the next column, `DEBIT` or `CREDIT` in a type column, or a minus sign for money going out. A second Dr/Cr column after the balance is read too, so an overdraft is not marked as a mistake.
- **Your own ledger of a bank account**, where a debit adds to the balance.
- **Journals** that print the voucher number on the first line of an entry only.
- **Invoice lists** with CGST, SGST and IGST, cess, freight, TCS, round-off or discount in their own columns. One invoice may take two rows when it has two tax rates.
- **Amounts** written as `1,00,000.50`, `₹500`, `(500.00)` or `500.00-`. Commas, semicolons or tabs between columns. Empty rows and subtotals.

## Try it without GitHub

With Node.js 20 or later:

```bash
git clone https://github.com/hemantlabs/BooksCI
node BooksCI/main.cjs path/to/your/files
```

The exit code is 0 when everything is fine, 1 when there are errors and 2 when a setting is wrong.

## When it helps

- Scripts export books or bank data into a repository and nobody opens every file.
- A team keeps month-end working papers in Git and wants a check before review.
- You publish sample finance data and want it to add up.
- You build an import tool and need to test its output.

Real books contain private information. Keep them in a private repository, or run the check on your own computer.

## Limits

- It reads CSV files, not Excel workbooks or PDFs.
- It finds figures that contradict each other. It cannot tell that an expense went to the wrong account or that an invoice is fake.
- A GSTIN can pass its check character and still be cancelled or belong to someone else. Look it up on the GST portal.
- A journal with no voucher number is checked as one whole file.
- A statement with one amount column needs something that says which way the money went. If no amount has a minus sign and there is no Dr/Cr, the file is left alone. So is a signed statement where most balances do not add up, because lists of unpaid bills look the same.
- GitHub shows only the first few marks from each step. The run summary lists up to 200 and the log has all of them.

## How it was tested

`node --test test.cjs` runs 39 tests with no packages. They plant every mistake above and expect the right rule on the right line, change one amount in each of 2,000 random journals, try all 525 single-character mistakes in a GSTIN and feed in file contents that imitate workflow commands. Twenty-four export formats are each tested twice, once clean and once with a changed figure. The check also runs on its [own examples](./examples) on every push.

## Similar projects

General CSV linters check that a file is well formed. BooksCI checks that the accounting inside it adds up. For books kept in plain text accounting, the checks built into [hledger](https://hledger.org/) and [Beancount](https://github.com/beancount/beancount) are the better choice.

Found a file it misreads? [Open an issue](https://github.com/hemantlabs/BooksCI/issues/new) with the column names and two or three made-up rows. Please do not post real records.

Made by [Hemant Raut](https://github.com/hemantlabs) with AI assistance. MIT licence.
