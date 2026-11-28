# SQLite: how one SQL statement runs

Where every box and arrow comes from. Source: [sqlite/sqlite](https://github.com/sqlite/sqlite) at commit [`77c6cc6`](https://github.com/sqlite/sqlite/tree/77c6cc66ae7bae539113f795f9bb16e3d1be4bde) (2026-11-20). Each line below was found in that commit by `evidence.mjs`; the check fails if any one of them is missing.

## Arrows

| Arrow | Label | Proof |
| --- | --- | --- |
| Your application → SQL interface | SQL | [src/sqlite.h.in:4670](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/sqlite.h.in#L4670) — the public call an application makes with its SQL text<br>`int sqlite3_prepare_v2(` |
| SQL interface → Tokenizer | prepare | [src/prepare.c:814](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/prepare.c#L814) — prepare hands the SQL text to the tokenizer<br>`sqlite3RunParser(&sParse, zSqlCopy);` |
| Tokenizer → Parser | tokens | [src/tokenize.c:713](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/tokenize.c#L713) — each token is fed to the parser<br>`sqlite3Parser(pEngine, tokenType, pParse->sLastToken);` |
| Parser → Code generator | parse tree | [src/parse.y:525](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/parse.y#L525) — a finished SELECT is passed to the code generator<br>`sqlite3Select(pParse, X, &dest);` |
| Code generator → Virtual machine | bytecode | [src/select.c:766](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/select.c#L766) — the generator appends instructions to the program<br>`sqlite3VdbeAddOp3(v, OP_MakeRecord, regBase+nOBSat, nBase-nOBSat, regOut);`<br>[src/vdbeaux.c:274](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/vdbeaux.c#L274) — adds one instruction to a virtual machine program<br>`int sqlite3VdbeAddOp3(Vdbe *p, int op, int p1, int p2, int p3){` |
| SQL interface → Virtual machine | step | [src/vdbeapi.c:940](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/vdbeapi.c#L940) — stepping a statement runs the virtual machine<br>`rc = sqlite3VdbeExec(p);` |
| Virtual machine → B-tree | cursors | [src/vdbe.c:4612](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/vdbe.c#L4612) — the OpenRead and OpenWrite instructions open a B-tree cursor<br>`rc = sqlite3BtreeCursor(pX, p2, wrFlag, pKeyInfo, pCur->uc.pCursor);` |
| B-tree → Pager | pages | [src/btree.c:2376](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/btree.c#L2376) — the B-tree asks the pager for a page<br>`rc = sqlite3PagerGet(pBt->pPager, pgno, (DbPage**)&pDbPage, flags);` |
| Pager → OS interface | read / write | [src/pager.c:3102](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/pager.c#L3102) — a page missing from the cache is read from the file<br>`rc = sqlite3OsRead(pPager->fd, pPg->pData, pPager->pageSize, iOffset);`<br>[src/pager.c:4542](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/pager.c#L4542) — changed pages are written back<br>`rc = sqlite3OsWrite(pPager->fd, pData, pPager->pageSize, offset);` |
| OS interface → Database file |  | [src/os.c:90](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/os.c#L90) — the call is passed to the implementation for this operating system<br>`return id->pMethods->xRead(id, pBuf, amt, offset);`<br>[src/os_unix.c:3474](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/os_unix.c#L3474) — which reads the bytes with pread()<br>`got = osPread(id->h, pBuf, cnt, offset);` |
| Pager → Write-ahead log | frames | [src/pager.c:3280](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/pager.c#L3280) — in WAL mode, changed pages go to the log instead<br>`rc = sqlite3WalFrames(pPager->pWal,` |
| Write-ahead log → OS interface |  | [src/wal.c:4048](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/wal.c#L4048) — the log is itself a file written through the OS interface<br>`rc = sqlite3OsWrite(p->pFd, pContent, iFirstAmt, iOffset);` |

## Boxes

| Box | Proof |
| --- | --- |
| Your application | Your own program: it is not part of SQLite's source. |
| SQL interface | [src/prepare.c:972](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/prepare.c#L972) — compiles SQL text into a prepared statement<br>`int sqlite3_prepare_v2(`<br>[src/vdbeapi.c:990](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/vdbeapi.c#L990) — runs a prepared statement<br>`int sqlite3_step(sqlite3_stmt *pStmt){` |
| Tokenizer | [src/tokenize.c:273](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/tokenize.c#L273) — returns the next token of the SQL text<br>`i64 sqlite3GetToken(const unsigned char *z, int *tokenType){` |
| Parser | [src/parse.y:59](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/parse.y#L59) — the grammar the parser is generated from<br>`%name sqlite3Parser` |
| Code generator | [src/select.c:7988](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/select.c#L7988) — generates the program for a SELECT<br>`int sqlite3Select(`<br>[src/where.c:7005](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/where.c#L7005) — generates the loops for a WHERE clause<br>`WhereInfo *sqlite3WhereBegin(`<br>[src/expr.c:5252](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/expr.c#L5252) — generates the code that evaluates an expression<br>`int sqlite3ExprCodeTarget(Parse *pParse, Expr *pExpr, int target){` |
| Virtual machine | [src/vdbe.c:903](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/vdbe.c#L903) — the loop that executes the bytecode program<br>`int sqlite3VdbeExec(` |
| B-tree | [src/btree.c:2565](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/btree.c#L2565) — opens a database file as a set of B-trees<br>`int sqlite3BtreeOpen(` |
| Pager | [src/pager.c:4796](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/pager.c#L4796) — the page cache with transactions and rollback<br>`int sqlite3PagerOpen(` |
| OS interface | [src/os_unix.c:3512](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/os_unix.c#L3512) — reads from a file on Unix systems<br>`static int unixRead(`<br>[src/os_win.c:1820](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/os_win.c#L1820) — reads from a file on Windows<br>`static int winRead(` |
| Database file | The database file on disk. |
| Write-ahead log | [src/wal.c:4376](https://github.com/sqlite/sqlite/blob/77c6cc66ae7bae539113f795f9bb16e3d1be4bde/src/wal.c#L4376) — appends changed pages to the log as frames<br>`int sqlite3WalFrames(` |
