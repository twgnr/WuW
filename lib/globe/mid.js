// Flaggenstaat eines Schiffs aus den ersten drei Ziffern der MMSI (Maritime Identification Digits, ITU).
const TABLE = `201al 202ad 203at 204pt 205be 206by 207bg 208va 209cy 210cy 211de 212cy 213ge 214md 215mt 216am 218de 219dk 220dk
224es 225es 226fr 227fr 228fr 229mt 230fi 231fo 232gb 233gb 234gb 235gb 236gi 237gr 238hr 239gr 240gr 241gr 242ma 243hu 244nl
245nl 246nl 247it 248mt 249mt 250ie 251is 252li 253lu 254mc 255pt 256mt 257no 258no 259no 261pl 262me 263pt 264ro 265se 266se
267sk 268sm 269ch 270cz 271tr 272ua 273ru 274mk 275lv 276ee 277lt 278si 279rs 301ai 303us 304ag 305ag 306cw 307aw 308bs 309bs
310bm 311bs 312bz 314bb 316ca 319ky 321cr 323cu 325dm 327do 329gp 330gd 331gl 332gt 334hn 336ht 338us 339jm 341kn 343lc 345mx
347mq 348ms 350ni 351pa 352pa 353pa 354pa 355pa 356pa 357pa 358pr 359sv 361pm 362tt 364tc 366us 367us 368us 369us 370pa 371pa
372pa 373pa 374pa 375vc 376vc 377vc 378vg 379vi 401af 403sa 405bd 408bh 410bt 412cn 413cn 414cn 416tw 417lk 419in 422ir 423az
425iq 428il 431jp 432jp 434tm 436kz 437uz 438jo 440kr 441kr 443ps 445kp 447kw 450lb 451kg 453mo 455mv 457mn 459np 461om 463pk
466qa 468sy 470ae 471ae 472tj 473ye 475ye 477hk 478ba 503au 506mm 508bn 510fm 511pw 512nz 514kh 515kh 518ck 520fj 525id 529ki
531la 533my 536mp 538mh 540nc 542nu 544nr 546pf 548ph 553pg 557sb 559as 561ws 563sg 564sg 565sg 566sg 567th 570to 572tv 574vn
576vu 577vu 601za 603ao 605dz 609bi 610bj 611bw 612cf 613cm 615cg 616km 617cv 619ci 620km 621dj 622eg 624et 625er 626ga 627gh
629gm 630gw 631gq 632gn 633bf 634ke 636lr 637lr 638ss 642ly 644ls 645mu 647mg 649ml 650mz 654mr 655mw 656ne 657ng 659na 661rw
662sd 663sn 664sc 666so 667sl 668st 669sz 670td 671tg 672tn 674tz 675ug 676cd 677tz 678zm 679zw 701ar 710br 720bo 725cl 730co
735ec 740fk 750gy 755py 760pe 765sr 770uy 775ve`;
const MID = new Map(TABLE.split(/\s+/).filter(Boolean).map((x) => [x.slice(0, 3), x.slice(3)]));

/** ISO-Code des Flaggenstaats oder null */
export const flagState = (mmsi) => MID.get(String(mmsi).slice(0, 3)) ?? null;
