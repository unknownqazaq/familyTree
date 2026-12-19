-- Phase 3a data migration: split "name(alt)" into name + alt_name for an
-- owner-approved list of persons (4 wives + 38 others).
--
-- Each UPDATE is guarded by `AND name = '<exact current name>'`, so a record
-- that was edited since the list was approved (or does not exist in this
-- database) is left untouched. The statements are therefore idempotent-safe.
--
-- The order of wives is NOT set here: the owner sets it manually.

UPDATE persons SET name = 'Күнбөпе', alt_name = NULL WHERE id = 103 AND name = 'Күнбөпе(жұбайы)';
UPDATE persons SET name = 'Жүзбике', alt_name = 'Жүзке' WHERE id = 107 AND name = 'Жүзбике (Жүзке жұбайы)';
UPDATE persons SET name = 'Бейбіт', alt_name = NULL WHERE id = 108 AND name = 'Бейбіт(жұбайы)';
UPDATE persons SET name = 'Ешіге', alt_name = 'Ешенай' WHERE id = 109 AND name = 'Ешіге(Ешенай жұбайы)';
UPDATE persons SET name = 'Байжігіт', alt_name = 'Жапақ' WHERE id = 100 AND name = 'Байжігіт(Жапақ)';
UPDATE persons SET name = 'Тоқтағұл', alt_name = 'Тошын' WHERE id = 123 AND name = 'Тоқтағұл(Тошын)';
UPDATE persons SET name = 'Мыржық', alt_name = 'Мыртық' WHERE id = 126 AND name = 'Мыржық(Мыртық)';
UPDATE persons SET name = 'Төлемыс', alt_name = 'Сақаба' WHERE id = 127 AND name = 'Төлемыс(Сақаба)';
UPDATE persons SET name = 'Амангүл', alt_name = 'Аманбол' WHERE id = 250 AND name = 'Амангүл(Аманбол)';
UPDATE persons SET name = 'Тоқтарбай', alt_name = 'Зәңгі' WHERE id = 300 AND name = 'Тоқтарбай(Зәңгі)';
UPDATE persons SET name = 'Бопыш', alt_name = 'Нұрқасым' WHERE id = 304 AND name = 'Бопыш(Нұрқасым)';
UPDATE persons SET name = 'Мысырхан', alt_name = 'Зәңгі' WHERE id = 544 AND name = 'Мысырхан(Зәңгі)';
UPDATE persons SET name = 'Рауыл', alt_name = 'Буырылтоғай' WHERE id = 607 AND name = 'Рауыл(Буырылтоғай)';
UPDATE persons SET name = 'Ыдырыш', alt_name = 'Діріш' WHERE id = 622 AND name = 'Ыдырыш(Діріш)';
UPDATE persons SET name = 'Қасен', alt_name = 'Қаби' WHERE id = 696 AND name = 'Қасен(Қаби)';
UPDATE persons SET name = 'Сақаба', alt_name = 'Шаңия' WHERE id = 1012 AND name = 'Сақаба(Шаңия)';
UPDATE persons SET name = 'Қалабай', alt_name = 'Шалабай' WHERE id = 1232 AND name = 'Қалабай(Шалабай)';
UPDATE persons SET name = 'Тондыбай', alt_name = 'Нұрдолла' WHERE id = 1286 AND name = 'Тондыбай(Нұрдолла)';
UPDATE persons SET name = 'Байғазы', alt_name = 'Бағай' WHERE id = 1292 AND name = 'Байғазы(Бағай)';
UPDATE persons SET name = 'Қамен', alt_name = 'Қасен' WHERE id = 1309 AND name = 'Қамен(Қасен)';
UPDATE persons SET name = 'Нұралы', alt_name = 'Нұрлан' WHERE id = 1322 AND name = 'Нұралы(Нұрлан)';
UPDATE persons SET name = 'Мұрсалып', alt_name = 'Мурсали' WHERE id = 1353 AND name = 'Мұрсалып(Мурсали)';
UPDATE persons SET name = 'Дәукеш', alt_name = 'Дәулетбек' WHERE id = 1370 AND name = 'Дәукеш(Дәулетбек)';
UPDATE persons SET name = 'Жусан', alt_name = 'Жусанбай' WHERE id = 1389 AND name = 'Жусан(Жусанбай)';
UPDATE persons SET name = 'Мәлиға', alt_name = 'Әлиман' WHERE id = 1656 AND name = 'Мәлиға(Әлиман)';
UPDATE persons SET name = 'Ыбырайым', alt_name = 'Тілеубек' WHERE id = 1957 AND name = 'Ыбырайым(Тілеубек)';
UPDATE persons SET name = 'Биқайша', alt_name = 'Жәмила' WHERE id = 1974 AND name = 'Биқайша(Жәмила)';
UPDATE persons SET name = 'Бұланбай', alt_name = 'Тортылу' WHERE id = 1986 AND name = 'Бұланбай(Тортылу)';
UPDATE persons SET name = 'Милю', alt_name = 'Әлмембет' WHERE id = 2102 AND name = 'Милю(Әлмембет)';
UPDATE persons SET name = 'Мұқат', alt_name = 'Бұқат' WHERE id = 2183 AND name = 'Мұқат(Бұқат)';
UPDATE persons SET name = 'Мүтәй', alt_name = 'Мұхаммедқали' WHERE id = 2246 AND name = 'Мүтәй(Мұхаммедқали)';
UPDATE persons SET name = 'Мәулітқан', alt_name = 'Мауылқан' WHERE id = 2287 AND name = 'Мәулітқан(Мауылқан)';
UPDATE persons SET name = 'Халымқан', alt_name = 'Қалымқан' WHERE id = 2300 AND name = 'Халымқан(Қалымқан)';
UPDATE persons SET name = 'Ахмед', alt_name = 'Ақымет' WHERE id = 2348 AND name = 'Ахмед(Ақымет)';
UPDATE persons SET name = 'Марғаш', alt_name = 'Малгаждар' WHERE id = 2377 AND name = 'Марғаш(Малгаждар)';
UPDATE persons SET name = 'Ниязбек', alt_name = 'Ликан' WHERE id = 2386 AND name = 'Ниязбек(Ликан)';
UPDATE persons SET name = 'Қызырбек', alt_name = 'Қонқай' WHERE id = 2387 AND name = 'Қызырбек(Қонқай)';
UPDATE persons SET name = 'Тоқалақ', alt_name = 'Домалақ' WHERE id = 2608 AND name = 'Тоқалақ(Домалақ)';
UPDATE persons SET name = 'Дыбай', alt_name = 'Нұрмұхамет' WHERE id = 2635 AND name = 'Дыбай(Нұрмұхамет)';
UPDATE persons SET name = 'Бадай', alt_name = 'Мәдиенет' WHERE id = 2637 AND name = 'Бадай(Мәдиенет)';
UPDATE persons SET name = 'Тұрсынбек', alt_name = 'Төкей' WHERE id = 2688 AND name = 'Тұрсынбек(Төкей)';
UPDATE persons SET name = 'Мәдей', alt_name = 'Мәрзия' WHERE id = 2690 AND name = 'Мәдей(Мәрзия)';
